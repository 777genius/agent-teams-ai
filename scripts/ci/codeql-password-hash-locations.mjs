import { execFileSync } from 'node:child_process';
import { closeSync, constants, fstatSync, openSync, readSync, writeFileSync } from 'node:fs';
import { isAbsolute, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ruleId = 'js/insufficient-password-hash';
const maximumInputBytes = 64 * 1024 * 1024;
const row = (value) => value && typeof value === 'object' && !Array.isArray(value);
const integer = (value) => Number.isSafeInteger(value) && value > 0 && value <= 10_000_000;
const sha = (value) => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const index = (value) => Number.isSafeInteger(value) && value >= 0;
const guid = (value) =>
  typeof value === 'string' &&
  value.length === 36 &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);

class RuleReferenceError extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}
const rejectRule = (reason) => {
  throw new RuleReferenceError(reason);
};
const ruleFailure = (error) =>
  error instanceof RuleReferenceError ? error.reason : 'malformedRuleReference';

/** Cache only this parse's bounded metadata; failed scans cannot restart per result. */
function metadataLookup(length, read, validate, visit) {
  const entries = new Map();
  let guids;
  const at = (position) => {
    if (!index(position) || position >= length()) rejectRule('unresolvedRuleReference');
    if (!entries.has(position)) {
      visit();
      try {
        const value = read(position);
        if (!row(value) || (value.guid !== undefined && !guid(value.guid)) || !validate(value))
          rejectRule('malformedRuleReference');
        entries.set(position, { value });
      } catch (error) {
        entries.set(position, { error: ruleFailure(error) });
      }
    }
    const entry = entries.get(position);
    if (entry.error) rejectRule(entry.error);
    return entry.value;
  };
  const byGuid = (value) => {
    if (!guids) {
      try {
        const positions = new Map(),
          count = length();
        for (let position = 0; position < count; position++) {
          const item = at(position);
          if (item.guid === undefined) continue;
          const key = item.guid.toLowerCase();
          positions.set(key, positions.has(key) ? -1 : position);
        }
        guids = { positions };
      } catch (error) {
        guids = { error: ruleFailure(error) };
      }
    }
    if (guids.error) rejectRule(guids.error);
    const position = guids.positions.get(value.toLowerCase());
    if (position === undefined) rejectRule('unresolvedRuleReference');
    if (position === -1) rejectRule('ambiguousRuleReference');
    return position;
  };
  return { at, byGuid };
}

function createRuleResolver(tool, visit) {
  const extensionCount = () => {
    if (tool.extensions === undefined) return 0;
    if (!Array.isArray(tool.extensions)) rejectRule('malformedRuleReference');
    return tool.extensions.length;
  };
  const components = metadataLookup(
    () => extensionCount() + 1,
    (position) => (position === 0 ? tool.driver : tool.extensions[position - 1]),
    (value) => typeof value.name === 'string',
    visit
  );
  const rules = new Map();
  return (result, observeRule) => {
    try {
      const reference = result.rule === undefined ? {} : result.rule;
      if (!row(reference)) rejectRule('malformedRuleReference');
      for (const value of [result.ruleId, reference.id])
        if (value !== undefined && typeof value !== 'string') rejectRule('malformedRuleReference');
      for (const value of [result.ruleIndex, reference.index])
        if (value !== undefined && !index(value)) rejectRule('malformedRuleReference');
      if (reference.guid !== undefined && !guid(reference.guid))
        rejectRule('malformedRuleReference');
      if (
        (result.ruleId !== undefined &&
          reference.id !== undefined &&
          result.ruleId !== reference.id) ||
        (result.ruleIndex !== undefined &&
          reference.index !== undefined &&
          result.ruleIndex !== reference.index)
      )
        rejectRule('conflictingRuleReference');
      const id = reference.id ?? result.ruleId,
        ruleIndex = reference.index ?? result.ruleIndex;
      const componentReference =
        reference.toolComponent === undefined ? {} : reference.toolComponent;
      if (
        !row(componentReference) ||
        (componentReference.index !== undefined && !index(componentReference.index)) ||
        (componentReference.name !== undefined && typeof componentReference.name !== 'string') ||
        (componentReference.guid !== undefined && !guid(componentReference.guid))
      )
        rejectRule('malformedRuleReference');
      // Bare legacy IDs do not claim a metadata lookup. Supplied rule objects do.
      if (result.rule === undefined && ruleIndex === undefined && id !== undefined) {
        observeRule?.(id);
        return id === ruleId ? 'selected' : 'unrelated';
      }
      if (ruleIndex === undefined && reference.guid === undefined)
        rejectRule('unresolvedRuleReference');
      let componentIndex =
        componentReference.index === undefined ? 0 : componentReference.index + 1;
      if (componentReference.guid !== undefined) {
        const found = components.byGuid(componentReference.guid);
        if (componentReference.index !== undefined && found !== componentIndex)
          rejectRule('conflictingRuleReference');
        componentIndex = found;
      }
      const component = components.at(componentIndex);
      if (componentReference.name !== undefined && componentReference.name !== component.name)
        rejectRule('conflictingRuleReference');
      if (!rules.has(componentIndex)) {
        if (component.rules === undefined) rejectRule('unresolvedRuleReference');
        if (!Array.isArray(component.rules)) rejectRule('malformedRuleReference');
        const values = component.rules;
        rules.set(
          componentIndex,
          metadataLookup(
            () => values.length,
            (position) => values[position],
            (value) => typeof value.id === 'string',
            visit
          )
        );
      }
      const descriptors = rules.get(componentIndex);
      let descriptorIndex = ruleIndex;
      if (reference.guid !== undefined) {
        const found = descriptors.byGuid(reference.guid);
        if (ruleIndex !== undefined && found !== ruleIndex) rejectRule('conflictingRuleReference');
        descriptorIndex = found;
      }
      const descriptor = descriptors.at(descriptorIndex);
      if (
        id !== undefined &&
        id !== descriptor.id &&
        !(
          id.startsWith(descriptor.id) &&
          id[descriptor.id.length] === '/' &&
          id.indexOf('/', descriptor.id.length + 1) === -1
        )
      )
        rejectRule('conflictingRuleReference');
      observeRule?.(descriptor.id, descriptor.properties?.['security-severity']);
      return descriptor.id === ruleId ? 'selected' : 'unrelated';
    } catch (error) {
      return ruleFailure(error);
    }
  };
}

/** Deliberately excludes every SARIF message, snippet, property and unrelated rule. */
export function collectPasswordHashLocations(
  sarif,
  { trackedPaths, workspace, provenance, observePrimary }
) {
  const report = {
    schemaVersion: 1,
    ruleId,
    status: 'complete',
    provenance,
    counts: { results: 0, flows: 0, threads: 0, locations: 0, omitted: 0 },
    omissionReasons: {
      malformedRuleReference: 0,
      unresolvedRuleReference: 0,
      conflictingRuleReference: 0,
      ambiguousRuleReference: 0,
      ruleMetadataLimit: 0,
      other: 0,
      analysisIncomplete: 0,
      invalidRun: 0,
      invalidInvocation: 0,
      invalidNotification: 0,
      invalidResult: 0,
      invalidLocation: 0,
      invalidFlow: 0,
      limitReached: 0,
    },
    results: [],
  };
  const incomplete = (reason = 'other') => {
    report.status = 'partial';
    report.counts.omitted++;
    report.omissionReasons[reason]++;
  };
  let remainingMetadata = 10_000;
  const visitMetadata = () => {
    if (!remainingMetadata) rejectRule('ruleMetadataLimit');
    remainingMetadata--;
  };
  if (provenance.analysisOutcome !== 'success') incomplete('analysisIncomplete');
  const unavailable = () => ({ ...report, status: 'unavailable', reason: 'invalid-sarif' });
  if (
    !row(sarif) ||
    sarif.version !== '2.1.0' ||
    !Array.isArray(sarif.runs) ||
    !sarif.runs.length ||
    sarif.runs.length > 16
  )
    return unavailable();
  const tracked = new Set(trackedPaths);
  const checkoutUrl = pathToFileURL(resolve(workspace) + sep).href;
  const relativeUri = (value) => {
    if (typeof value !== 'string' || !value || value.length > 4096) return undefined;
    try {
      const decoded = decodeURIComponent(value);
      if (
        /^[a-z][a-z0-9+.-]*:/i.test(decoded) ||
        /[\\\0\r\n?#]/u.test(decoded) ||
        isAbsolute(decoded) ||
        decoded.split('/').some((part) => !part || part === '.' || part === '..')
      )
        return undefined;
      return decoded;
    } catch {
      return undefined;
    }
  };
  for (const [runIndex, run] of sarif.runs.entries()) {
    if (!row(run) || run.tool?.driver?.name !== 'CodeQL' || !Array.isArray(run.results)) {
      incomplete('invalidRun');
      continue;
    }
    const resolveRule = createRuleResolver(run.tool, visitMetadata);
    if (run.invocations !== undefined) {
      if (!Array.isArray(run.invocations) || run.invocations.length > 64)
        incomplete('invalidInvocation');
      else
        for (const invocation of run.invocations) {
          if (
            !row(invocation) ||
            invocation.executionSuccessful === false ||
            (invocation.executionSuccessful !== undefined &&
              typeof invocation.executionSuccessful !== 'boolean')
          )
            incomplete('invalidInvocation');
          for (const kind of ['toolExecutionNotifications', 'toolConfigurationNotifications']) {
            const notifications = invocation?.[kind];
            if (
              notifications !== undefined &&
              (!Array.isArray(notifications) ||
                notifications.length > 128 ||
                notifications.some((value) => !row(value) || value.level === 'error'))
            )
              incomplete('invalidNotification');
          }
        }
    }
    const resolveLocation = (location) => {
      if (!row(location)) return undefined;
      const path = relativeUri(location.uri);
      if (!path) return undefined;
      if (location.uriBaseId !== undefined) {
        if (typeof location.uriBaseId !== 'string') return undefined;
        // CodeQL's portable source-root convention uses the caller's checkout
        // only when the entire map is absent. Never override an explicit map.
        const configuredCheckout =
          location.uriBaseId === '%SRCROOT%' && run.originalUriBaseIds === undefined;
        if (!configuredCheckout) {
          const base = run.originalUriBaseIds?.[location.uriBaseId];
          // The standard absolute checkout base is accepted internally, never emitted.
          if (!row(base) || base.uriBaseId !== undefined || base.uri !== checkoutUrl)
            return undefined;
        }
      }
      return tracked.has(path) ? path : undefined;
    };
    const artifact = (reference) => {
      if (!row(reference)) return undefined;
      if (reference.index !== undefined) {
        if (
          !Number.isSafeInteger(reference.index) ||
          reference.index < 0 ||
          !Array.isArray(run.artifacts)
        )
          return undefined;
        const indexed = run.artifacts?.[reference.index]?.location;
        if (
          !row(indexed) ||
          (indexed.index !== undefined && indexed.index !== reference.index)
        )
          return undefined;
        const path = resolveLocation(indexed);
        const explicit = {
          uri: reference.uri === undefined ? indexed.uri : reference.uri,
          uriBaseId: reference.uriBaseId === undefined ? indexed.uriBaseId : reference.uriBaseId,
        };
        return path && resolveLocation(explicit) === path ? path : undefined;
      }
      return resolveLocation(reference);
    };
    const projectLocation = (location) => {
      const physical = location?.physicalLocation,
        region = physical?.region;
      const path = artifact(physical?.artifactLocation);
      if (
        !path ||
        !row(region) ||
        !integer(region.startLine) ||
        (region.startColumn !== undefined && !integer(region.startColumn)) ||
        (region.endLine !== undefined &&
          (!integer(region.endLine) || region.endLine < region.startLine)) ||
        (region.endColumn !== undefined &&
          (!integer(region.endColumn) ||
            ((region.endLine ?? region.startLine) === region.startLine &&
              region.startColumn !== undefined &&
              region.endColumn < region.startColumn)))
      )
        return undefined;
      return {
        path,
        startLine: region.startLine,
        ...(region.startColumn === undefined ? {} : { startColumn: region.startColumn }),
        ...(region.endLine === undefined ? {} : { endLine: region.endLine }),
        ...(region.endColumn === undefined ? {} : { endColumn: region.endColumn }),
      };
    };
    for (const [resultIndex, result] of run.results.entries()) {
      if (report.counts.results >= 10_000) {
        incomplete('limitReached');
        break;
      }
      report.counts.results++;
      if (!row(result)) {
        incomplete('invalidResult');
        continue;
      }
      const resolution = resolveRule(
        result,
        observePrimary &&
          ((id, rawSeverity) => {
            const locations = Array.isArray(result.locations) ? result.locations : [];
            if (!/^js\/[a-z][a-z0-9-]{0,127}$/.test(id) || !locations.length) {
              observePrimary(null, locations.length || 1);
              return;
            }
            const score =
              typeof rawSeverity === 'number' ||
              (typeof rawSeverity === 'string' &&
                /^(?:\d(?:\.\d{1,6})?|10(?:\.0{1,6})?)$/.test(rawSeverity))
                ? Number(rawSeverity)
                : NaN;
            for (const location of locations.slice(0, 256)) {
              const projected = projectLocation(location);
              if (!projected) {
                observePrimary(null);
                continue;
              }
              observePrimary({
                ruleId: id,
                path: projected.path,
                line: projected.startLine,
                ...(Number.isFinite(score) && score >= 0 && score <= 10
                  ? { securitySeverity: score }
                  : {}),
              });
            }
            if (locations.length > 256) observePrimary(null, locations.length - 256, true);
          })
      );
      if (resolution === 'unrelated') continue;
      if (resolution !== 'selected') {
        incomplete(resolution);
        continue;
      }
      if (report.results.length >= 128) {
        incomplete('limitReached');
        break;
      }
      const selected = { runIndex, resultIndex, locations: [] };
      report.results.push(selected);
      const add = (location, identity) => {
        if (report.counts.locations >= 4096) {
          incomplete('limitReached');
          return false;
        }
        report.counts.locations++;
        const projected = projectLocation(location);
        if (!projected) {
          incomplete('invalidLocation');
          return true;
        }
        selected.locations.push({ ...identity, ...projected });
        return true;
      };
      for (const kind of ['locations', 'relatedLocations']) {
        const values = result[kind];
        if (!Array.isArray(values)) {
          if (kind === 'locations' || values !== undefined) incomplete('invalidLocation');
          continue;
        }
        if (kind === 'locations' && !values.length) incomplete('invalidLocation');
        for (let index = 0; index < Math.min(values.length, 4096); index++)
          if (!add(values[index], { kind, locationIndex: index })) break;
        if (values.length > 4096) incomplete('limitReached');
      }
      if (!Array.isArray(result.codeFlows) || !result.codeFlows.length) {
        incomplete('invalidFlow');
        continue;
      }
      for (const [codeFlowIndex, flow] of result.codeFlows.entries()) {
        if (report.counts.flows >= 512) {
          incomplete('limitReached');
          break;
        }
        report.counts.flows++;
        if (!Array.isArray(flow?.threadFlows) || !flow.threadFlows.length) {
          incomplete('invalidFlow');
          continue;
        }
        for (const [threadFlowIndex, thread] of flow.threadFlows.entries()) {
          if (report.counts.threads >= 1024) {
            incomplete('limitReached');
            break;
          }
          report.counts.threads++;
          if (!Array.isArray(thread?.locations) || !thread.locations.length) {
            incomplete('invalidFlow');
            continue;
          }
          for (
            let locationIndex = 0;
            locationIndex < Math.min(thread.locations.length, 4096);
            locationIndex++
          ) {
            const entry = thread.locations[locationIndex];
            let location = entry?.location;
            if (entry?.index !== undefined) {
              const indexed =
                Array.isArray(run.threadFlowLocations) &&
                Number.isSafeInteger(entry.index) &&
                entry.index >= 0
                  ? run.threadFlowLocations?.[entry.index]?.location
                  : undefined;
              location = location === undefined ? indexed : undefined;
            }
            if (!add(location, { kind: 'flow', codeFlowIndex, threadFlowIndex, locationIndex }))
              break;
          }
          if (thread.locations.length > 4096) incomplete('limitReached');
        }
      }
    }
  }
  return report;
}

export function readPasswordHashLocations(path, options) {
  let descriptor;
  try {
    descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const original = fstatSync(descriptor);
    if (!original.isFile() || original.size > maximumInputBytes) throw new Error();
    const bytes = Buffer.alloc(original.size + 1);
    let count = 0;
    while (count < bytes.length) {
      const read = readSync(descriptor, bytes, count, bytes.length - count, null);
      if (!read) break;
      count += read;
    }
    const current = fstatSync(descriptor);
    if (
      count !== original.size ||
      current.size !== original.size ||
      current.mtimeMs !== original.mtimeMs
    )
      throw new Error();
    return collectPasswordHashLocations(
      JSON.parse(bytes.subarray(0, count).toString('utf8')),
      options
    );
  } catch {
    return {
      schemaVersion: 1,
      ruleId,
      status: 'unavailable',
      reason: 'unreadable-sarif',
      provenance: options.provenance,
    };
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

function main() {
  const git = (...args) =>
    execFileSync('git', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  const workspace = git('rev-parse', '--show-toplevel').trim();
  const checkoutSha = git('rev-parse', 'HEAD').trim(),
    treeSha = git('rev-parse', 'HEAD^{tree}').trim();
  if (!sha(checkoutSha) || !sha(treeSha) || process.env.GITHUB_SHA !== checkoutSha)
    throw new Error('Source identity unavailable');
  git('diff', '--quiet', 'HEAD', '--');
  const analysisOutcome = process.env.CODEQL_ANALYSIS_OUTCOME;
  if (!['success', 'failure', 'cancelled', 'skipped'].includes(analysisOutcome))
    throw new Error('Analysis outcome unavailable');
  const provenance = { checkoutSha, treeSha, language: 'javascript-typescript', analysisOutcome };
  for (const key of ['GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT']) {
    const value = process.env[key];
    if (!/^[1-9][0-9]{0,19}$/.test(value ?? '')) throw new Error('Run identity unavailable');
    provenance[key] = value;
  }
  if (!/^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/.test(process.env.GITHUB_JOB ?? ''))
    throw new Error('Job identity unavailable');
  provenance.job = process.env.GITHUB_JOB;
  if (sha(process.env.CODEQL_PR_HEAD_SHA)) provenance.prHeadSha = process.env.CODEQL_PR_HEAD_SHA;
  const directory = process.env.CODEQL_SARIF_DIRECTORY;
  const trackedPaths = git('ls-tree', '-r', '-z', '--full-tree', 'HEAD')
    .split('\0')
    .flatMap((entry) => {
      const match = /^(?:100644|100755) blob [a-f0-9]{40}\t([\s\S]+)$/.exec(entry);
      return match ? [match[1]] : [];
    });
  const findingMetadata = {
    provenance,
    baseline: 'not-compared',
    rows: [],
    omitted: 0,
    truncated: 0,
    unknownSeverity: 0,
  };
  let metadataBytes = Buffer.byteLength(JSON.stringify(findingMetadata)) + 1024;
  const options = {
    trackedPaths,
    workspace,
    provenance,
    observePrimary(entry, count = 1, truncated = false) {
      if (!entry) {
        findingMetadata[truncated ? 'truncated' : 'omitted'] += count;
        return;
      }
      const bytes = Buffer.byteLength(JSON.stringify(entry)) + 1;
      if (findingMetadata.rows.length >= 256 || metadataBytes + bytes > 60 * 1024) {
        findingMetadata.truncated++;
        return;
      }
      metadataBytes += bytes;
      findingMetadata.rows.push(entry);
      if (entry.securitySeverity === undefined) findingMetadata.unknownSeverity++;
    },
  };
  const report = readPasswordHashLocations(
    directory ? resolve(directory, 'javascript.sarif') : '',
    options
  );
  findingMetadata.status = report.status;
  if (report.status !== 'unavailable' && (findingMetadata.omitted || findingMetadata.truncated))
    findingMetadata.status = 'partial';
  findingMetadata.sourceOmissions = report.counts?.omitted ?? null;
  findingMetadata.emitted = findingMetadata.rows.length;
  const bytes = JSON.stringify(report, null, 2) + '\n';
  if (Buffer.byteLength(bytes) > 1024 * 1024) throw new Error('Diagnostic size limit');
  const output = process.env.CODEQL_FLOW_OUTPUT;
  const temporary = process.env.RUNNER_TEMP;
  if (
    !temporary ||
    !isAbsolute(temporary) ||
    !output ||
    resolve(output) !== resolve(temporary, 'codeql-password-hash-locations.json')
  )
    throw new Error('Diagnostic output unavailable');
  writeFileSync(output, bytes, { flag: 'wx', mode: 0o600 });
  console.log(
    JSON.stringify({
      status: report.status,
      counts: report.counts ?? null,
      omissionReasons: report.omissionReasons ?? null,
      findingMetadata,
    })
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch {
    console.error('CodeQL source-location diagnostic unavailable');
    process.exitCode = 1;
  }
}
