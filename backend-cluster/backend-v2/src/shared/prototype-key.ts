/**
 * The body parser refuses a JSON body with a `__proto__` key anywhere in it
 * (co-body parses with @hapi/bourne, `protoAction: "error"`), and that guard
 * against prototype poisoning stays. Plain `JSON.parse` reads such a body, so
 * a refusal that only asked "is it JSON?" told the caller its framing was
 * wrong and left the key in place (w31-routine/663). Each surface names it
 * with {@link PROTOTYPE_KEY_REFUSAL}.
 */
export const PROTOTYPE_KEY_REFUSAL =
  'holds a "__proto__" key, which the server refuses; rename or remove that key';

/**
 * Whether a parsed JSON value has an own `__proto__` key at any depth.
 * Iterative, as the parser's own scan is, and without spreading children into
 * a call: a refused body can nest deeper, or hold a longer array, than a
 * call's stack or argument list takes.
 */
export function holdsPrototypeKey(value: unknown): boolean {
  const pending = [value];
  while (pending.length > 0) {
    const node = pending.pop();
    if (node === null || typeof node !== "object") continue;
    if (Object.prototype.hasOwnProperty.call(node, "__proto__")) return true;
    for (const child of Object.values(node)) pending.push(child);
  }
  return false;
}
