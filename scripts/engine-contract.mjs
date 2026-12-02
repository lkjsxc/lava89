// Generate validators directly from the worktree TypeScript AST; no hand-copied shapes.
import ts from 'typescript';
import { readFile } from 'node:fs/promises';
const protocolPath = 'web/src/engine/protocol.ts';
const options = { noLib: true, types: [], module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler };
const host = ts.createCompilerHost(options);
// Follow the protocol's relative imports without pulling in package or ambient types.
host.resolveModuleNameLiterals = (imports, importer) => imports.map(({ text }) => ({
  resolvedModule: text.startsWith('./') || text.startsWith('../')
    ? ts.resolveModuleName(text, importer, options, host).resolvedModule
    : undefined,
}));
const program = ts.createProgram([protocolPath], options, host);
const checker = program.getTypeChecker();
const file = program.getSourceFile(protocolPath);
const aliases = new Map(file.statements.filter(ts.isTypeAliasDeclaration).map((s) => [s.name.text, s.type]));
const shapes = new WeakMap();

function aliasType(node, symbol) {
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  const declaration = symbol?.declarations?.find(ts.isTypeAliasDeclaration);
  if (declaration && !declaration.typeParameters && !node.typeArguments) return declaration.type;
  throw new Error(`unhandled type ${node.getText()}`);
}

function shape(node) {
  if (ts.isParenthesizedTypeNode(node) || ts.isTypeOperatorNode(node)) return shape(node.type);
  if (ts.isTypeReferenceNode(node)) {
    const symbol = checker.getSymbolAtLocation(node.typeName);
    if (!symbol?.declarations) {
      const name = node.typeName.getText();
      if (name === 'ArrayBuffer' && !node.typeArguments) return { buffer: true };
      if (name === 'Blob' && !node.typeArguments) return { blob: true };
      if (name === 'NonNullable' && node.typeArguments?.length === 1) {
        return { nonNullable: shape(node.typeArguments[0]) };
      }
    }
    return shape(aliasType(node, symbol));
  }
  if (shapes.has(node)) return shapes.get(node);
  const result = {};
  // Structural recursion (such as ArticleBlock) shares the same eventual shape.
  shapes.set(node, result);
  Object.assign(result, structure(node));
  return result;
}
function structure(node) {
  if (ts.isIndexedAccessTypeNode(node)) {
    const index = node.indexType;
    // Only resolve a literal property of a known object.
    if (ts.isLiteralTypeNode(index) && ts.isStringLiteral(index.literal) && index.literal.text.length <= 256) {
      const property = Object.getOwnPropertyDescriptor(shape(node.objectType).object ?? {}, index.literal.text)?.value;
      if (property) return property.optional ? { union: [property.shape, { literal: undefined }] } : property.shape;
    }
    throw new Error(`unhandled indexed type ${node.getText()}`);
  }
  if (ts.isUnionTypeNode(node)) return { union: node.types.map(shape) };
  if (ts.isIntersectionTypeNode(node)) return { intersection: node.types.map(shape) };
  if (ts.isArrayTypeNode(node)) return { array: shape(node.elementType) };
  if (ts.isTupleTypeNode(node)) return { tuple: node.elements.map(shape) };
  if (ts.isTypeLiteralNode(node)) return { object: Object.fromEntries(node.members.map((m) => [m.name.text, { optional: !!m.questionToken, shape: shape(m.type) }])) };
  if (ts.isLiteralTypeNode(node)) {
    if (node.literal.kind === ts.SyntaxKind.TrueKeyword) return { literal: true };
    if (node.literal.kind === ts.SyntaxKind.FalseKeyword) return { literal: false };
    if (node.literal.kind === ts.SyntaxKind.NullKeyword) return { literal: null };
    if (ts.isNumericLiteral(node.literal)) return { literal: Number(node.literal.text) };
    return { literal: node.literal.text };
  }
  // `never` only appears on optional fields that must be absent (ReplyParent); no value matches it.
  if (node.kind === ts.SyntaxKind.NeverKeyword) return { never: true };
  // An explicit unknown is an opaque payload, as in SyncRecord.content.
  if (node.kind === ts.SyntaxKind.UnknownKeyword) return { opaque: true };
  const primitive = new Map([[ts.SyntaxKind.StringKeyword, 'string'], [ts.SyntaxKind.NumberKeyword, 'number'], [ts.SyntaxKind.BooleanKeyword, 'boolean']]).get(node.kind);
  if (primitive) return { primitive };
  throw new Error(`unhandled type ${node.getText()}`);
}
function valid(s, v) {
  if (s.union) return s.union.some((t) => valid(t, v));
  if (s.intersection) return s.intersection.every((t) => valid(t, v));
  if (s.nonNullable) return v != null && valid(s.nonNullable, v);
  if (s.opaque) return true;
  if ('literal' in s) return v === s.literal;
  if (s.primitive) return typeof v === s.primitive && (s.primitive !== 'number' || Number.isFinite(v));
  if (s.array) return Array.isArray(v) && v.every((x) => valid(s.array, x));
  if (s.tuple) return Array.isArray(v) && v.length === s.tuple.length
    && s.tuple.every((part, index) => valid(part, v[index]));
  if (s.buffer) return v instanceof ArrayBuffer;
  if (s.blob) return v instanceof Blob;
  if (s.object) return v !== null && typeof v === 'object' && Object.entries(s.object).every(([k, t]) =>
    (t.optional && v[k] === undefined) || (Object.hasOwn(v, k) && valid(t.shape, v[k])));
  return false;
}
export const protocolVersion=Number(file.text.match(/PROTOCOL_VERSION\s*=\s*(\d+)/)?.[1]);
if(!Number.isInteger(protocolVersion))throw new Error('missing protocol number');
const schema = shape(aliases.get('FromEngine'));
export function validateReplies(messages) {
  for (const msg of messages) if (!valid(schema, msg)) throw new Error('protocol shape mismatch (payload redacted)');
}
function tags(alias, key) {
  // Coverage needs discriminants only; payload imports are not reply schemas.
  function collect(node) {
    if (ts.isParenthesizedTypeNode(node) || ts.isTypeOperatorNode(node)) return collect(node.type);
    if (ts.isUnionTypeNode(node) || ts.isIntersectionTypeNode(node)) return node.types.flatMap(collect);
    if (ts.isTypeReferenceNode(node)) return collect(aliasType(node, checker.getSymbolAtLocation(node.typeName)));
    const property = ts.isTypeLiteralNode(node) && node.members.find(member => member.name?.text === key);
    return property && ts.isLiteralTypeNode(property.type) && ts.isStringLiteral(property.type.literal)
      ? [property.type.literal.text] : [];
  }
  return collect(aliases.get(alias));
}
export const sources = tags('Source', 'source');
export const actionKinds = [...new Set(tags('Action', 'a'))];
export const messageKinds = tags('ToEngine', 't');
export const sourceKinds = shape(aliases.get('Source')).union.map((s) => s.literal);
export function assertCoverage(actual, expected, name) {
  const absent = expected.filter((k) => !actual.has(k));
  if (absent.length) throw new Error(`missing ${name} scenarios: ${absent.join(', ')}`);
}

const mock = (await Promise.all(['engine.ts','emoji-lists.ts'].map(name=>readFile('web/src/engine/mock/'+name,'utf8')))).join('\n');
export const mockMessageKinds=[...new Set([...mock.matchAll(/msg\.t\s*(?:===|!==)\s*'([^']+)'/g)].map(m=>m[1]))];
const actions=(await Promise.all(['actions.ts','emoji-lists.ts'].map(name=>readFile('web/src/engine/mock/'+name,'utf8')))).join('\n');
const zaps=await readFile('web/src/engine/mock/zaps.ts','utf8');
export const mockActionKinds=[...new Set([...actions.matchAll(/(?:case\s+|(?:a|action)\.a\s*===\s*)'([^']+)'/g)].map(m=>m[1]).concat(/action\.a\s*!==\s*'zap\.invoice'/.test(zaps)?['zap.invoice']:[]))];
