import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inspectHar } from './inspect-network-har.mjs';

const SCRIPT = fileURLToPath(new URL('./inspect-network-har.mjs', import.meta.url));
const withTemp = callback => {
  const dir = mkdtempSync(join(tmpdir(), 'threads-har-test-'));
  try { callback(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
};

const entry = (url, overrides = {}) => ({ request: { url, method: 'POST', headers: [{name:'Cookie',value:'SECRET_COOKIE'}], postData: { mimeType: 'application/x-www-form-urlencoded', text: new URLSearchParams({fb_api_req_friendly_name:'BarcelonaSearchResultsQuery', doc_id:'28768213336137323', lsd:'SECRET_LSD', fb_dtsg:'SECRET_DTSG',variables:JSON.stringify({query:'SECRET_SEARCH', after:'SECRET_CURSOR', count:20})}).toString() } }, response: { status:200, headers:[{name:'Set-Cookie',value:'SECRET_SET_COOKIE'}],content:{text:JSON.stringify({data:{searchResults:{edges:[{node:{id:'SECRET_ID',caption:{text:'SECRET_POST'},user:{username:'SECRET_PERSON'},like_count:4}}]}}})}}, ...overrides });

test('records static operation metadata and structural fields without secrets or payload values', () => {
  const report=inspectHar({log:{entries:[entry('https://www.threads.com/graphql/query?token=SECRET_URL_TOKEN')]}});
  const text=JSON.stringify(report);
  assert.doesNotMatch(text,/SECRET_/);
  assert.equal(report.requests[0].operation,'BarcelonaSearchResultsQuery');
  assert.equal(report.requests[0].docId,'28768213336137323');
  assert.equal(report.requests[0].variables.after,'string');
  assert.equal(report.requests[0].response.data.searchResults.edges.item.node.id,'string');
});

test('accepts only an allowlisted operation name from the friendly-name header', () => {
  const row=entry('https://www.threads.com/graphql');
  row.request.postData.text='variables='+encodeURIComponent('{"count":20}');
  row.request.headers=[{name:'X-FB-Friendly-Name',value:'BarcelonaProfileThreadsTabQuery'}];
  const report=inspectHar({log:{entries:[row]}});
  assert.equal(report.requests[0].operation,'BarcelonaProfileThreadsTabQuery');
  row.request.headers[0].value='SECRET_OPERATION';
  assert.equal(inspectHar({log:{entries:[row]}}).requests[0].operation,undefined);
  assert.doesNotMatch(JSON.stringify(inspectHar({log:{entries:[row]}})),/SECRET_OPERATION/);
});

test('admits only exact official HTTPS origins and templates user or id path segments', () => {
  const report=inspectHar({log:{entries:[entry('https://i.instagram.com/api/v1/text_feed/123456789/replies/'),entry('https://www.threads.com/@SECRET_PERSON/post/SECRET_CODE'),entry('https://www.threads.com.evil.test/graphql'),entry('http://www.threads.com/graphql'),entry('https://www.threads.com:8888/graphql')]}});
  assert.equal(report.requests.length,2);
  assert.equal(report.requests[0].path,'/api/v1/text_feed/{segment}/replies');
  assert.doesNotMatch(JSON.stringify(report),/SECRET_|123456789|evil/);
});

test('untrusted payload cannot inject arbitrary operation, method, status or property keys', () => {
  const row=entry('https://www.threads.com/graphql');
  row.request.method='SECRET_METHOD';row.response.status='SECRET_STATUS';
  row.request.postData.text='operationName=SECRET_OPERATION&variables='+encodeURIComponent('{"SECRET_KEY":"SECRET_VALUE","__proto__":{"SECRET_KEY":1}}');
  const report=inspectHar({log:{entries:[row]}});
  assert.equal(report.requests[0].method,'OTHER');assert.equal(report.requests[0].status,null);
  // Field names matching the sensitive-key pattern are omitted too.
  assert.doesNotMatch(JSON.stringify(report),/SECRET_/);
});

test('encoded and invalid response bodies are omitted and malformed HAR fails without reflection', () => {
  const row=entry('https://www.threads.com/graphql');row.response.content={encoding:'base64',text:'SECRET_BASE64'};
  assert.equal(inspectHar({log:{entries:[row]}}).requests[0].response,undefined);
  assert.throws(()=>inspectHar({bad:'SECRET_INPUT'}),/^Error: invalid_har$/);
});

test('CLI writes only a new separate output and never overwrites source or existing output', () => withTemp(dir => {
  const input=join(dir,'private.har'); const output=join(dir,'metadata.json');
  const source=JSON.stringify({log:{entries:[entry('https://www.threads.com/graphql') ]}});
  writeFileSync(input,source);
  const same=spawnSync(process.execPath,[SCRIPT,input,input],{encoding:'utf8'});
  assert.notEqual(same.status,0); assert.equal(readFileSync(input,'utf8'),source);
  writeFileSync(output,'KEEP_EXISTING');
  const exists=spawnSync(process.execPath,[SCRIPT,input,output],{encoding:'utf8'});
  assert.notEqual(exists.status,0); assert.equal(readFileSync(output,'utf8'),'KEEP_EXISTING');
  rmSync(output);
  const ok=spawnSync(process.execPath,[SCRIPT,input,output],{encoding:'utf8'});
  assert.equal(ok.status,0,ok.stderr); assert.match(readFileSync(output,'utf8'),/BarcelonaSearchResultsQuery/);
  assert.doesNotMatch(readFileSync(output,'utf8'),/SECRET_/);
}));

test('CLI errors do not echo malformed HAR content', () => withTemp(dir => {
  const input=join(dir,'bad.har'); const output=join(dir,'metadata.json');
  writeFileSync(input,'SECRET_RAW_HAR');
  const result=spawnSync(process.execPath,[SCRIPT,input,output],{encoding:'utf8'});
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/Could not inspect HAR/);
  assert.doesNotMatch(result.stderr,/SECRET_RAW_HAR/);
}));
