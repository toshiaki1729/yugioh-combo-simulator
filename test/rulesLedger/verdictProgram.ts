import { resolve, relative } from 'node:path';
import ts from 'typescript';

const projectFile = 'tsconfig.app.json';
const contractFile = 'test/rulesLedger/verdictPayload.ts';

export function sourcePath(file: string) {
  return relative(process.cwd(), file).replaceAll('\\', '/');
}

export function makeVerdictProgram(overrides: ReadonlyMap<string, string>, oldProgram?: ts.Program) {
  const config = ts.readConfigFile(projectFile, ts.sys.readFile);
  if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'));
  const { options, fileNames } = ts.parseJsonConfigFileContent(config.config, ts.sys, process.cwd());
  const host = ts.createCompilerHost(options);
  const readFile = host.readFile;
  const fileExists = host.fileExists;
  host.readFile = file => overrides.get(sourcePath(file)) ?? readFile(file);
  host.fileExists = file => overrides.has(sourcePath(file)) || fileExists(file);
  const rootNames = [...new Set([...fileNames.map(file => resolve(file)), resolve(contractFile),
    ...[...overrides.keys()].map(file => resolve(file))])];
  return ts.createProgram({ rootNames, options, host, oldProgram });
}

export function producerKey(source: ts.SourceFile, node: ts.Node) {
  return `${sourcePath(source.fileName)}:${node.getStart(source)}:${node.end}:${node.kind}`;
}
