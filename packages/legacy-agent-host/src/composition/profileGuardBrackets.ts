import { originalWriteEpoch } from '../adapters/fs/verificationPass.js';

type Lose = () => void;

/**
 * `current`: withCurrent of one proof. `pair`: a member pair read of one base proof; public reads
 * inside its body (including reentry from metadata callbacks) borrow nothing from it. `read`: one
 * synchronous pure read with no proof of its own.
 */
type BracketKind = 'current' | 'pair' | 'read';

/** How one `withGuard` call reads its template guard inside the brackets around it. */
export interface ProfileGuardRead {
  /** Whether the guard is read right before the inspected work. */
  readonly opens: boolean;
  /** Finish the call: read the guard after the work now, or leave it to the bracket holding it. */
  close(covered: ReadonlySet<Lose>, read: () => void): void;
}

interface HeldGuard {
  readonly read: () => void;
  readonly covered: Set<Lose>;
}

type Outcome<T> = { value: T } | { error: unknown };

const FULL: ProfileGuardRead = Object.freeze({
  opens: true,
  close(covered: ReadonlySet<Lose>, read: () => void) {
    try {
      read();
    } catch (error) {
      for (const lose of covered) lose();
      throw error;
    }
  },
});

let uses = 0;

/**
 * One synchronous bracket around reads of profile proofs. A `current` or `pair` bracket reads its
 * proof completely at an opening and at a closing boundary; everything between is inside both.
 *
 * A template guard (`withGuard`) is still read before and after every inspection, but the closing
 * read may be left to the bracket: a guard read at an opening boundary closes at the closing
 * boundary (where the same guard runs anyway), and a guard first read inside the body of a
 * `current` or `read` bracket stays open until that bracket ends, so later inspections inside it
 * borrow both reads. A failed closing read loses every proof whose read relied on the guard left
 * open, exactly as that proof's own failed closing read would. An original write ends borrowing
 * for every later read; boundaries and closing reads themselves always read.
 *
 * A `current` bracket also covers its own proof in its body: reads of that proof skip only its
 * original guard, which both boundaries run themselves. Brackets nest as a stack, never outlive
 * their synchronous call and are never passed to caller code.
 */
export class ProfileGuardBracket {
  static readonly #stack: ProfileGuardBracket[] = [];
  #phase: 'opening' | 'body' | 'closing' = 'opening';
  #used = 0;
  #failed = false;
  readonly #epoch = originalWriteEpoch();
  readonly #open = new Map<() => void, HeldGuard>();
  readonly #dependents = new Set<Lose>();

  private constructor(
    readonly proof: object | undefined,
    readonly kind: BracketKind
  ) {}

  /** `boundary` reads `proof` completely; it runs right before and right after `body`. */
  static run<T>(proof: object, kind: 'current' | 'pair', boundary: () => void, body: () => T): T {
    const { outcome } = ProfileGuardBracket.#execute(proof, kind, boundary, body);
    if ('error' in outcome) throw outcome.error;
    return outcome.value;
  }

  /**
   * One synchronous pure read. Template guards it opens are read once at first use and once after
   * it. If such a closing read fails, its losses apply and `read` runs once more completely, so it
   * reports what its own reads see after the loss.
   */
  static read<T>(read: () => T): T {
    const { outcome, failed } = ProfileGuardBracket.#execute(undefined, 'read', () => {}, read);
    if (failed) return read();
    if ('error' in outcome) throw outcome.error;
    return outcome.value;
  }

  /** A `current` bracket in its body covers this proof's original guard. */
  static covers(proof: object | undefined): boolean {
    if (proof === undefined) return false;
    const epoch = originalWriteEpoch();
    return ProfileGuardBracket.#stack.some(
      (bracket) => bracket.proof === proof && bracket.kind === 'current' && bracket.#lends(epoch)
    );
  }

  /** Mark the start of one complete original read; see {@link depend}. */
  static mark(): number {
    return uses;
  }

  /** The original read since `mark` relied on every bracket that left a guard open for it. */
  static depend(mark: number, lose: Lose): void {
    if (uses === mark) return;
    for (const bracket of ProfileGuardBracket.#stack)
      if (bracket.#used > mark) bracket.#dependents.add(lose);
  }

  static guard(guard: () => void): ProfileGuardRead {
    const stack = ProfileGuardBracket.#stack,
      epoch = originalWriteEpoch();
    let lender: ProfileGuardBracket | undefined;
    for (let index = stack.length - 1; index >= 0; index--) {
      const bracket = stack[index]!;
      if (!bracket.#lends(epoch)) continue;
      if (bracket.#open.has(guard)) return bracket.#defer(guard, false);
      lender = bracket; // The outermost lender keeps a first read open the longest.
    }
    if (lender) return lender.#defer(guard, true);
    const top = stack.at(-1);
    if (top === undefined || top.#epoch !== epoch) return FULL;
    if (top.#phase === 'opening') return top.#defer(guard, !top.#open.has(guard));
    const held = top.#phase === 'closing' ? top.#open.get(guard) : undefined;
    if (!held) return FULL;
    return {
      opens: false,
      close: (covered, read) => {
        top.#open.delete(guard);
        top.#close(read, held.covered, covered);
      },
    };
  }

  static #execute<T>(
    proof: object | undefined,
    kind: BracketKind,
    boundary: () => void,
    body: () => T
  ): { outcome: Outcome<T>; failed: boolean } {
    const bracket = new ProfileGuardBracket(proof, kind),
      stack = ProfileGuardBracket.#stack;
    stack.push(bracket);
    let outcome: Outcome<T> | undefined;
    try {
      try {
        boundary();
      } catch (error) {
        outcome = { error };
      }
      if (!outcome) {
        bracket.#phase = 'body';
        try {
          outcome = { value: body() };
        } catch (error) {
          outcome = { error };
        }
        bracket.#phase = 'closing';
        try {
          boundary();
        } catch (error) {
          if ('value' in outcome) outcome = { error };
        }
      }
      bracket.#phase = 'closing';
      for (const [guard, held] of [...bracket.#open]) {
        bracket.#open.delete(guard);
        try {
          bracket.#close(held.read, held.covered);
        } catch (error) {
          if ('value' in outcome) outcome = { error };
        }
      }
    } finally {
      if (stack.pop() !== bracket) throw new Error('profile guard bracket stack corrupted');
    }
    return { outcome, failed: bracket.#failed };
  }

  #lends(epoch: number): boolean {
    return this.kind !== 'pair' && this.#phase === 'body' && this.#epoch === epoch;
  }

  #defer(guard: () => void, opens: boolean): ProfileGuardRead {
    this.#used = ++uses;
    return {
      opens,
      close: (covered, read) => {
        let held = this.#open.get(guard);
        if (!held) this.#open.set(guard, (held = { read, covered: new Set() }));
        for (const lose of covered) held.covered.add(lose);
      },
    };
  }

  #close(read: () => void, ...covered: ReadonlySet<Lose>[]): void {
    try {
      read();
    } catch (error) {
      this.#failed = true;
      for (const set of covered) for (const lose of set) lose();
      for (const lose of this.#dependents) lose();
      throw error;
    }
  }
}
