// {{ trigger.email }} and {{ steps.classify.label }}. A string that is exactly one tag keeps the value's type.
const lookup = (path: string, scope: any) => path.trim().split('.').reduce((v, k) =>
  v != null && Object.hasOwn(Object(v), k) ? v[k] : undefined, scope);
const show = (v: unknown) => v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);

export function render(value: any, scope: object): any {
  if (typeof value === 'string') {
    const whole = value.match(/^\{\{([^{}]+)\}\}$/);
    return whole ? lookup(whole[1], scope) : value.replace(/\{\{([^{}]+)\}\}/g, (_, p) => show(lookup(p, scope)));
  }
  if (Array.isArray(value)) return value.map((v) => render(v, scope));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, render(v, scope)]));
  return value;
}
