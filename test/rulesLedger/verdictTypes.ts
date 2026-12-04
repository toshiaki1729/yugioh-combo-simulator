import ts from 'typescript';
import type { SourceIndex } from './verdictFlow.ts';

export function literalValues(type: ts.Type, options: ReadonlySet<string> | readonly string[]) {
  const has = (s: string) => Array.isArray(options) ? options.includes(s) : (options as Set<string>).has(s);
  return (type.isUnion() ? type.types : [type]).every(t => t.isStringLiteral() && has(t.value));
}

export function createTypeInspection(index: SourceIndex) {
  const { checker } = index;
  const contract = index.contract;
  const payload = checker.getTypeFromTypeNode(contract.type);
  const signatures = (payload.isUnion() ? payload.types : [payload]).map(t =>
    t.getProperties().map(prop => [prop.name, checker.getTypeOfSymbol(prop)] as const));
  const directCache = new Map<ts.Type, boolean>();
  function direct(type: ts.Type): boolean {
    if (directCache.has(type)) return directCache.get(type)!;
    if (type.isUnion()) return type.types.some(direct);
    const result = signatures.some(keys => keys.every(([key, expected]) => {
      const prop = type.getProperty(key);
      if (!prop || prop.flags & ts.SymbolFlags.Optional) return false;
      const field = checker.getTypeOfSymbol(prop);
      if (expected.flags & ts.TypeFlags.Unknown) return true;
      return !(field.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never))
        && checker.isTypeAssignableTo(field, expected);
    }));
    directCache.set(type, result);
    return result;
  }

  // 配列・辞書・プロジェクトのレコードをたどる。循環の途中で false をキャッシュしない。
  const contained = new Map<ts.Type, boolean>();
  const hidden = new Map<ts.Type, boolean>();
  function contains(root: ts.Type, opaque = false) {
    const cache = opaque ? hidden : contained;
    const seen = new Set<ts.Type>();
    function inspect(type: ts.Type): boolean {
      if (cache.has(type)) return cache.get(type)!;
      if (seen.has(type)) return false;
      seen.add(type);
      if (opaque ? !!(type.flags & (ts.TypeFlags.Unknown | ts.TypeFlags.Any)) : direct(type)) return true;
      if (type.isUnion()) return type.types.some(inspect);
      if (!(type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection))) return false;
      if (type.getCallSignatures().length) return false;
      const awaited = checker.getAwaitedType(type);
      if (awaited && awaited !== type && inspect(awaited)) return true;
      if (checker.getIndexInfosOfType(type).some(info => inspect(info.type))) return true;
      if (type.flags & ts.TypeFlags.Object && (type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference
        && checker.getTypeArguments(type as ts.TypeReference).some(inspect)) return true;
      return type.getProperties().some(property => {
        const decl = property.valueDeclaration;
        if (!decl || decl.getSourceFile().isDeclarationFile) return false;
        return inspect(checker.getTypeOfSymbol(property));
      });
    }
    const result = inspect(root);
    cache.set(root, result);
    if (!result) for (const type of seen) cache.set(type, false);
    return result;
  }
  return { direct, contains };
}
