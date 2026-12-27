// Best-effort TypeScript return-schema extraction for the actual controller contract.
// Unknown/dynamic JSON remains unconstrained; explicit schemas override inferred ones.
const ts=require('typescript');
function responses(program){
 const checker=program.getTypeChecker(),out={};
 const schema=(raw,depth=0,seen=new Set())=>{
  const t=checker.getAwaitedType(raw)||raw;
  if(depth>10||seen.has(t))return {};
  const flags=t.flags;
  if(flags&(ts.TypeFlags.Any|ts.TypeFlags.Unknown|ts.TypeFlags.Never|ts.TypeFlags.Void|ts.TypeFlags.Undefined))return {};
  if(flags&ts.TypeFlags.Null)return {nullable:true};
  if(t.isUnion()){
   const types=t.types.filter(x=>!(x.flags&(ts.TypeFlags.Null|ts.TypeFlags.Undefined))),nullable=types.length!==t.types.length;
   if(types.length&&types.every(x=>x.isStringLiteral()))return {type:'string',enum:types.map(x=>x.value),...(nullable?{nullable:true}:{})};
   if(types.length===1)return {...schema(types[0],depth+1,seen),...(nullable?{nullable:true}:{})};
   const variants=types.map(x=>schema(x,depth+1,seen));
   if(variants.some(x=>Object.keys(x).length===0))return {};
   return {anyOf:variants,...(nullable?{nullable:true}:{})};
  }
  if(flags&ts.TypeFlags.StringLike)return {type:'string'};
  if(flags&ts.TypeFlags.NumberLike)return {type:'number'};
  if(flags&ts.TypeFlags.BooleanLike)return {type:'boolean'};
  if(flags&ts.TypeFlags.BigIntLike)return {type:'string'};
  if(t.symbol?.name==='Date')return {type:'string',format:'date-time'};
  if(checker.isArrayType(t)||checker.isTupleType(t)){
   const args=checker.getTypeArguments(t);return {type:'array',items:args.length===1?schema(args[0],depth+1,seen):{}};
  }
  if(t.getCallSignatures().length)return {};
  const next=new Set(seen);next.add(t);
  const properties={},required=[];
  for(const p of t.getProperties().slice(0,100)){
   const decl=p.valueDeclaration||p.declarations?.[0];if(!decl)continue;
   const pt=checker.getTypeOfSymbolAtLocation(p,decl);
   if(pt.getCallSignatures().length||p.name.startsWith('__@'))continue;
   properties[p.name]=schema(pt,depth+1,next);if(!(p.flags&ts.SymbolFlags.Optional))required.push(p.name);
  }
  const index=t.getStringIndexType();
  if(!Object.keys(properties).length&&!index)return {};
  return {type:'object',...(Object.keys(properties).length?{properties}:{}),...(required.length?{required}:{}),...(index?{additionalProperties:schema(index,depth+1,next)}:{})};
 };
 for(const file of program.getSourceFiles().filter(f=>f.fileName.endsWith('.controller.ts')&&!f.isDeclarationFile)){
  for(const cls of file.statements.filter(ts.isClassDeclaration)){
   if(!cls.name)continue;
   for(const member of cls.members.filter(ts.isMethodDeclaration)){
    if(!ts.isIdentifier(member.name)||!ts.getDecorators(member)?.some(d=>ts.isCallExpression(d.expression)&&['Get','Post','Patch','Delete','Put'].includes(d.expression.expression.getText(file))))continue;
    const signature=checker.getSignatureFromDeclaration(member);if(signature)out[cls.name.text+'_'+member.name.text]=schema(checker.getReturnTypeOfSignature(signature));
   }
  }
 }
 return out;
}
module.exports={responses};
