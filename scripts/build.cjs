const ts=require('typescript');
const fs=require('node:fs');
const {responses}=require('./response-schemas.cjs');
const {before}=require('@nestjs/swagger/plugin');
const config=ts.readConfigFile('tsconfig.json',ts.sys.readFile);
if(config.error)throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText,'\n'));
const parsed=ts.parseJsonConfigFileContent(config.config,ts.sys,process.cwd());
const program=ts.createProgram(parsed.fileNames,parsed.options);
const diagnostics=[...parsed.errors,...ts.getPreEmitDiagnostics(program)];
if(diagnostics.some(d=>d.category===ts.DiagnosticCategory.Error)){
 console.error(ts.formatDiagnosticsWithColorAndContext(diagnostics,{getCanonicalFileName:x=>x,getCurrentDirectory:()=>process.cwd(),getNewLine:()=> '\n'}));process.exit(1);
}
const emitted=program.emit(undefined,undefined,undefined,false,{before:[before({dtoFileNameSuffix:['.controller.ts'],controllerFileNameSuffix:['.controller.ts'],classValidatorShim:true,skipAutoHttpCode:true},program)]});
if(emitted.emitSkipped||emitted.diagnostics.some(d=>d.category===ts.DiagnosticCategory.Error))process.exit(1);

fs.mkdirSync('dist',{recursive:true});fs.writeFileSync('dist/response-schemas.json',JSON.stringify(responses(program)));
