import { getQuickJS, shouldInterruptAfterDeadline } from 'quickjs-emscripten';
// User code runs in a WASM interpreter: no require, network, filesystem or process. 1s and 32 MB limits.
export async function sandbox(code: string, input: unknown) {
  const QuickJS = await getQuickJS();
  const program = `const input = ${JSON.stringify(input)};\nJSON.stringify((() => {\n${code}\n})() ?? null)`;
  const out = QuickJS.evalCode(program, { shouldInterrupt: shouldInterruptAfterDeadline(Date.now() + 1000), memoryLimitBytes: 32 << 20 });
  return JSON.parse(out as string);
}
