// undici publishes no types for its module paths; this one exports the same Agent class.
// fetchOpenCodeNative.ts references this file, so every program that compiles it sees the type.
declare module 'undici/lib/dispatcher/agent.js' {
  import { Agent } from 'undici';
  export default Agent;
}
