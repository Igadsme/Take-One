const assert=require('node:assert/strict');
const doc=require('../dist/openapi.json');
assert(Object.keys(doc.paths).length>=90,'Expected complete route inventory');
const body=(path,method='post')=>doc.paths[path][method].requestBody.content['application/json'].schema.$ref.split('/').pop();
assert(doc.components.schemas[body('/api/v1/auth/register')].required.includes('password'));
assert(doc.components.schemas[body('/api/v1/activities/{id}/respond')].properties.revision.type==='number');
assert(doc.components.schemas[body('/api/v1/memories/activities/{id}','put')].properties.note.maxLength===2000);
assert(doc.paths['/api/v1/admin/metrics'].get.security.some(x=>x.bearer!==undefined));
assert.equal(doc.paths['/api/v1/media'].post.requestBody.content['multipart/form-data'].schema.properties.file.format,'binary');
function check(value){if(value&&typeof value==='object'){if(value.$ref?.startsWith('#/components/schemas/'))assert(doc.components.schemas[value.$ref.split('/').pop()],'Missing schema '+value.$ref);Object.values(value).forEach(check);}}
check(doc);
const operations=Object.values(doc.paths).flatMap(path=>Object.values(path));assert(operations.every(op=>Object.entries(op.responses).some(([status,r])=>status.startsWith('2')&&r.content)),'Missing success response content');
console.log(operations.length+' HTTP operations have success schemas');
console.log('OpenAPI route and schema validation passed: '+Object.keys(doc.paths).length+' paths');
