// Layout and settings are plain data embedded in game modules. Only edit a standalone
// exported object literal. In particular, examples inside comments and strings are text.
export class MetadataError extends Error {}

// Scan token boundaries without importing or evaluating the game. Track template
// substitutions so a nested template cannot expose the outer template's text.
export function* tokens(code) {
  const lex = /\/\/[^\r\n\u2028\u2029]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[\w$]+|\S/g;
  const template = /\\[\s\S]|\$\{|`/g;
  const regex = /\/(?:\\[^\r\n]|\[(?:\\[^\r\n]|[^\]\\\n\r])*\]|[^/\\[\r\n])+\/[a-z]*/y;
  const ends = [];
  let depth = 0, prev = '';
  for (let match; (match = lex.exec(code));) {
    let value = match[0];
    if (value.startsWith('//') || value.startsWith('/*')) continue;
    if (value === '`' || (value === '}' && ends.at(-1) === depth)) {
      if (value === '}') ends.pop();
      template.lastIndex = lex.lastIndex;
      let stop;
      do { stop = template.exec(code); } while (stop?.[0].startsWith('\\'));
      if (!stop) return;
      if (stop[0] === '${') ends.push(depth);
      lex.lastIndex = template.lastIndex;
      value = '`';
    } else if (value === '/' && (!prev || /^(?:[({[,:;=!?&|+*~-]|return|throw|case|yield|await)$/.test(prev))) {
      regex.lastIndex = match.index;
      if (regex.test(code)) { lex.lastIndex = regex.lastIndex; value = '/…/'; }
    } else if (value === '{') depth++;
    else if (value === '}') depth--;
    yield { value, start: match.index, end: lex.lastIndex, top: !depth && !ends.length };
    prev = value;
  }
}

// Allow common formatting changes (unquoted keys, single quotes and trailing
// commas). Nothing else in a hand-written initializer is safe to replace.
function literal(source) {
  const json = source.replace(/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[\w$]+(?=\s*:)|,(?=\s*[}\]])/g, (v) => {
    if (v[0] === '"') return v;
    if (v[0] === "'") return '"' + v.slice(1, -1).replace(/\\[\s\S]|"/g, (s) => s === "\\'" ? "'" : s === '"' ? '\\"' : s) + '"';
    return v === ',' ? '' : JSON.stringify(v);
  });
  return JSON.parse(json);
}

function binding(code, name) {
  if (!code.includes(name)) return null;
  const stream = tokens(code);
  const next = () => stream.next().value;
  for (const token of stream) {
    if (!token.top || token.value !== 'export') continue;
    const kind = next()?.value;
    if (!['const', 'let', 'var'].includes(kind) || next()?.value !== name) continue;
    const invalid = new MetadataError(`Use export const ${name} = {...}; with a plain data object before editing it here.`);
    if (kind !== 'const' || next()?.value !== '=') throw invalid;
    const open = next();
    if (open?.value !== '{') throw invalid;
    for (const close of stream) {
      if (close.value !== '}' || !close.top) continue;
      const after = next();
      const semi = after?.value === ';';
      if (after && !semi && !/^\s*[\r\n]/.test(code.slice(close.end, after.start).replace(/\/\/[^\r\n]*/g, ''))) throw invalid;
      if (after && !semi && !/^[a-zA-Z_$]/.test(after.value)) throw invalid;
      let data;
      try { data = literal(code.slice(open.start, close.end)); } catch { throw invalid; }
      return { data, start: token.start, end: semi ? after.end : close.end, from: open.start, to: close.end };
    }
    throw invalid;
  }
  return null;
}

// Strict read lets validation distinguish an absent optional declaration from a malformed one.
export function readMetadataStrict(code, name) {
  return binding(code, name)?.data;
}

export function readMetadata(code, name) {
  try { return binding(code, name)?.data ?? {}; }
  catch (e) { if (e instanceof MetadataError) return {}; throw e; }
}

export function writeMetadata(code, name, data) {
  const found = binding(code, name);
  if (data === null) {
    if (!found) return code;
    const rest = code.slice(0, found.start) + code.slice(found.end);
    // A hand-edited game may refer to the binding elsewhere. Keep it defined.
    if (!new RegExp(`\\b${name}\\b`).test(rest)) return rest.replace(/\s*$/, '\n');
    data = {};
  }
  const text = JSON.stringify(data);
  if (found) return code.slice(0, found.from) + text + code.slice(found.to);
  return `${code.replace(/\s*$/, '')}\n\nexport const ${name} = ${text};\n`;
}
