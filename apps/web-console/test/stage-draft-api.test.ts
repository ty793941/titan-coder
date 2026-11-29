import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGateway } from '../server/gateway.mjs';

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => { while(cleanup.length) await cleanup.pop()!(); });
async function fixture() {
  const proposal = { taskId:'task-1',taskVersion:2,stage:'research',title:'研究草稿',content:'待验证：退款状态来源',sourceArtifacts:[{artifactId:'q-1',checksum:`sha256:${'a'.repeat(64)}`}],previousArtifactId:null };
  const checksum = `sha256:${createHash('sha256').update(JSON.stringify(proposal)).digest('hex')}`;
  const turn = {id:randomUUID(),mode:'stage-draft',status:'completed',stageDraft:proposal,stageDraftChecksum:checksum};
  const saved: unknown[] = [];
  const conversations = { request: vi.fn(async (_op:string, projectId:string, _input?:unknown, _context?:unknown) => ({projectId,turns:[turn]})), close:async()=>{} };
  const cp = createServer(async (req,res) => {
    res.setHeader('content-type','application/json');
    if (req.url?.endsWith('/stage-drafts/context')) { res.end(JSON.stringify({...proposal, taskTitle:'退款',goal:'可追溯',acceptanceCriteria:['看进度'],sourceContents:[{artifactId:'q-1',content:'已批准范围'}],title:undefined,content:undefined})); return; }
    if (req.url?.endsWith('/stage-drafts/accept')) { const chunks=[]; for await (const chunk of req) chunks.push(chunk); saved.push(JSON.parse(Buffer.concat(chunks).toString())); res.statusCode=201; res.end(JSON.stringify({artifact:{artifactId:'artifact-new'}})); return; }
    res.end(JSON.stringify({projects:[{id:'project-1',name:'退款',goal:'目标'}],tasks:[],runs:[],sessions:[],daemons:[]}));
  });
  cp.listen(0,'127.0.0.1'); await once(cp,'listening');
  const gateway = createGateway({root:process.cwd(),consoleToken:'offline-console',controlPlaneUrl:`http://127.0.0.1:${(cp.address() as {port:number}).port}`,conversations});
  gateway.server.listen(0,'127.0.0.1'); await once(gateway.server,'listening');
  const base=`http://127.0.0.1:${(gateway.server.address() as {port:number}).port}`;
  const csrf=(await (await fetch(`${base}/local-api/status`)).json()).csrfToken;
  const post=(path:string,body:unknown,token=csrf)=>fetch(`${base}${path}`,{method:'POST',headers:{origin:base,'content-type':'application/json','x-titan-csrf':token},body:JSON.stringify(body)});
  cleanup.push(async()=>{await gateway.close();cp.closeAllConnections();await new Promise<void>(resolve=>cp.close(()=>resolve()));});
  return {post,turn,proposal,checksum,saved,conversations};
}
describe('阶段草稿网关可信边界',()=>{
  it('只从服务端读取任务及批准上游，拒绝客户端上下文与版本错配',async()=>{
    const h=await fixture();
    const body={requestId:randomUUID(),text:'整理研究草稿',provider:'qwen',mode:'stage-draft',taskId:'task-1',taskVersion:2,stage:'research'};
    expect((await h.post('/local-api/projects/project-1/conversation/turns',body)).status).toBe(202);
    expect(h.conversations.request).toHaveBeenCalledWith('send','project-1',expect.objectContaining({mode:'stage-draft'}),expect.objectContaining({stageDraftContext:expect.objectContaining({taskVersion:2,sourceContents:[{artifactId:'q-1',content:'已批准范围'}]})}));
    expect((await h.post('/local-api/projects/project-1/conversation/turns',{...body,taskVersion:3})).status).toBe(409);
    expect((await h.post('/local-api/projects/project-1/conversation/turns',{...body,stageDraftContext:{}})).status).toBe(400);
  });
  it('确认从私有历史取正文并要求CSRF，屏蔽通用代理旁路',async()=>{
    const h=await fixture();
    const path='/local-api/projects/project-1/tasks/task-1/stage-drafts/accept';
    const body={turnId:h.turn.id,proposalChecksum:h.checksum,taskId:'task-1',taskVersion:2,confirmed:true};
    expect((await h.post(path,body,'')).status).toBe(403);
    expect((await h.post(path,{...body,content:'替换正文'})).status).toBe(400);
    expect((await h.post(path,{...body,proposalChecksum:`sha256:${'0'.repeat(64)}`})).status).toBe(409);
    expect((await h.post(path,body)).status).toBe(201);
    expect(h.saved).toEqual([{sourceTurnId:h.turn.id,proposalChecksum:h.checksum,proposal:h.proposal,confirmed:true}]);
    expect((await h.post('/api/projects/project-1/tasks/task-1/stage-drafts/accept',{...body,proposal:h.proposal})).status).toBe(403);
  });
});
