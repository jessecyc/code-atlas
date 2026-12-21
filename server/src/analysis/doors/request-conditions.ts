/**
 * Whether a request can meet a condition at all. A check that runs before every request often looks at the address or
 * the method first (`if path.startswith("/v1/")`), so for other addresses it can refuse nothing.
 */

interface Request {
  method: string;
  /** address as it is registered: `/v1/notes/{id}` */
  path: string;
}

/** false only when the words of a condition rule this request out; everything else may happen */
export function canMeet(conditions: string[], request: Request): boolean {
  return conditions.every((condition) => {
    // with an "or" the other side can still be true, and "not (a and b)" is one as well
    if (/\|\||\bor\b|^not \(/.test(condition)) return true;
    return condition.split(/&&|\band\b/).every((part) => pathFits(part, request.path) && methodFits(part, request.method.toUpperCase()));
  });
}

function pathFits(part: string, path: string): boolean {
  const [, notBefore, , prefix] = /(!|\bnot\s+)?[\w.]*\bpath(?:name)?\.starts[wW]ith\(\s*(["'`])(.+?)\2/.exec(part) ?? [];
  if (prefix !== undefined) return startsWith(path, prefix) !== Boolean(notBefore);
  const [, operator, , whole] = /\bpath(?:name)?\s*([!=]==?)\s*(["'`])(.+?)\2/.exec(part) ?? [];
  return whole === undefined || hasParameter(path) || (path === whole) === operator.startsWith('=');
}

const hasParameter = (path: string): boolean => /[:{<*]/.test(path);
const startsWith = (path: string, prefix: string): boolean => path.startsWith(prefix) || (hasParameter(path) && prefix.startsWith(path.split(/[:{<*]/)[0]));

function methodFits(part: string, method: string): boolean {
  if (!/^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(method)) return true;
  const [, operator, one] = /\bmethod\b["'\]]*\s*([!=]==?)\s*["'](\w+)["']/.exec(part) ?? [];
  if (one) return (one.toUpperCase() === method) === operator.startsWith('=');
  const inList = /\bmethod\b["'\]]*\s+(not\s+)?in\s*[([{]([^)\]}]+)/.exec(part) ?? /(!)?[([]([^\])]+)\]?\)?\.(?:includes|has)\([\w.]*\bmethod\)/.exec(part);
  if (!inList) return true;
  const listed = inList[2].split(',').some((m) => m.replace(/["'\s]/g, '').toUpperCase() === method);
  return listed !== Boolean(inList[1]);
}
