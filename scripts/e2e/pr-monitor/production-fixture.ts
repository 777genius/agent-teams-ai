import type { FixtureState } from './fixture-state.ts';

export const PRODUCTION_SHA = 'd'.repeat(40);
export const ROLLBACK_SHA = 'e'.repeat(40);
export const PRODUCTION_HEAD = 'f'.repeat(40);
export const HEALTH_HOST = 'health.pr-monitor.example';
export const IMAGE = 'test/fixture';
export const ENVIRONMENT = 'TEST-production';

export function productionTime(state: FixtureState): string | null {
  return state.phase === 'production' || state.phase === 'rollback'
    ? (state.productionAt ?? null)
    : null;
}

export function productionMetadataBanner(files: { statePath: string; auditPath: string }): string {
  // External network fixture only. Production URL validation, DNS pinning,
  // authorization challenge, response limits and digest verification remain in the app.
  return [
    "if(process.type==='browser' && require('node:worker_threads').isMainThread){",
    "const dns=require('node:dns/promises'), https=require('node:https'), fs=require('node:fs'), crypto=require('node:crypto');",
    "const {EventEmitter}=require('node:events'), {Readable}=require('node:stream');",
    'const originalLookup=dns.lookup, originalRequest=https.request;',
    'const healthHost=' + JSON.stringify(HEALTH_HOST) + ', image=' + JSON.stringify(IMAGE) + ';',
    'const commit=' +
      JSON.stringify(PRODUCTION_SHA) +
      ', rollback=' +
      JSON.stringify(ROLLBACK_SHA) +
      ';',
    'const auditPath=' +
      JSON.stringify(files.auditPath) +
      ', statePath=' +
      JSON.stringify(files.statePath) +
      ';',
    "const addresses=[{address:'8.8.8.8',family:4}];",
    "const assert=require('node:assert/strict');",
    "const isFixtureHost=(host)=>host===healthHost||host==='ghcr.io';",
    'dns.lookup=async(host,options)=>isFixtureHost(host)?addresses:originalLookup(host,options);',
    "const mediaType='application/vnd.oci.image.manifest.v1+json';",
    "const manifest=(revision)=>({schemaVersion:2,mediaType,annotations:{'org.opencontainers.image.revision':revision},layers:[{digest:'sha256:'+'a'.repeat(64),size:4096}]});",
    'https.request=(url,options,callback)=>{',
    '  const target=new URL(String(url));',
    '  if(!isFixtureHost(target.hostname))return originalRequest(url,options,callback);',
    '  const req=new EventEmitter();',
    "  req.destroy=(error)=>{if(error)req.emit('error',error);req.emit('close');};",
    '  req.end=()=>{',
    '    queueMicrotask(()=>{try{',
    "      assert.equal(options.method,'GET');assert.equal(options.agent,false);assert.equal(typeof options.lookup,'function');",
    "      if(options.signal?.aborted)throw new Error('Cancelled fixture request');",
    '      options.lookup(target.hostname,{all:true},(error,pinned)=>{',
    "        if(error){req.emit('error',error);return;}assert.deepEqual(pinned,addresses);",
    '        const auth=options.headers?.Authorization;',
    "        const state=JSON.parse(fs.readFileSync(statePath,'utf8'));",
    "        assert(['production','rollback'].includes(state.phase),'Production request outside explicitly configured fixture phase');",
    "        fs.appendFileSync(auditPath,JSON.stringify({provider:'production-metadata',host:target.hostname,path:target.pathname,phase:state.phase,hasBearer:typeof auth==='string'})+'\\n');",
    '        let status=200, body=null, headers={};',
    '        if(target.hostname===healthHost){',
    "          assert.equal(target.pathname,'/status');assert.equal(target.search,'');assert.equal(auth,undefined);",
    "          if(state.healthResponse==='unavailable'){status=500;body={message:'TEST_SECRET_PROVIDER_PAYLOAD'};}",
    "          else body={commit:state.phase==='rollback'?rollback:commit,healthy:state.healthResponse!=='unhealthy',private:'TEST_SECRET_PROVIDER_PAYLOAD'};",
    "        }else if(target.pathname==='/token'){",
    "          assert.equal(auth,undefined);assert.equal(target.searchParams.get('service'),'ghcr.io');assert.equal(target.searchParams.get('scope'),'repository:'+image+':pull');",
    "          body={token:'TEST-ANONYMOUS-PULL'};",
    '        }else{',
    "          assert(target.pathname==='/v2/'+image+'/manifests/'+commit||target.pathname==='/v2/'+image+'/manifests/latest','Unexpected registry endpoint');",
    "          assert.equal(target.search,'');",
    '          if(!auth){status=401;headers[\'www-authenticate\']=\'Bearer realm="https://ghcr.io/token",service="ghcr.io",scope="repository:\'+image+\':pull"\';}',
    "          else{assert.equal(auth,'Bearer TEST-ANONYMOUS-PULL');body=manifest(target.pathname.endsWith('/latest')&&state.phase==='rollback'?rollback:commit);headers['content-type']=mediaType;}",
    '        }',
    '        const bytes=Buffer.from(JSON.stringify(body));',
    "        if(status===200){headers['content-length']=String(bytes.length);if(target.hostname==='ghcr.io'&&target.pathname.includes('/manifests/'))headers['docker-content-digest']='sha256:'+crypto.createHash('sha256').update(bytes).digest('hex');}",
    "        const response=Readable.from([bytes]);response.statusCode=status;response.headers=headers;callback(response);req.emit('close');",
    '      });',
    "    }catch(error){req.emit('error',error);}});",
    '  };return req;',
    "};require('node:module').syncBuiltinESMExports();",
    '}',
  ].join('\n');
}
