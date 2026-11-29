"""真实控制面与PostgreSQL，模型使用明确标记的离线夹具。"""
import argparse
import json
import uuid
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument('--base-url', default='http://127.0.0.1:5177')
parser.add_argument('--screenshots', default='/tmp')
args = parser.parse_args()
with sync_playwright() as p:
    browser = p.chromium.launch(channel='chrome', headless=True)
    page = browser.new_page(viewport={'width':1440,'height':1100})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    base = args.base_url
    def post(path, body):
        response = page.request.post(base + path, data=body, headers={'Origin':base,'Idempotency-Key':str(uuid.uuid4())})
        assert response.ok, (response.status,response.text())
        return response.json()
    project = post('/api/projects', {'name':'阶段草稿闭环 · 离线验收','goal':'让客户清楚了解退款进度','idempotencyKey':str(uuid.uuid4())})
    task = post('/api/projects/'+project['id']+'/tasks', {'title':'退款进度阶段草稿','goal':'建立可追溯的退款状态','acceptanceCriteria':['可查看进度','异常有说明'],'priority':'high','idempotencyKey':str(uuid.uuid4())})
    tid = task['id']
    question = post('/api/tasks/'+tid+'/artifacts', {'type':'questions','content':'# 已批准范围\n客户可查看退款进度，异常原因与通知频率待确认。','sourceArtifacts':[]})
    post('/api/artifacts/'+question['artifactId']+'/approve', {})
    post('/api/tasks/'+tid+'/stage', {'stage':'research','expectedVersion':1})
    def chat():
        page.goto(base+'/#/projects/'+project['id'],wait_until='networkidle')
        page.reload(wait_until='networkidle')
        page.get_by_role('button',name='询问项目经理').click()
        page.get_by_label('本次意图').select_option('stage-draft')
        page.get_by_label('工作目标',exact=True).select_option(tid)
        return page.get_by_role('region',name='项目经理对话')
    panel = chat()
    def generate(text='基于已批准资料整理当前阶段，未知事实标为待确认。'):
        page.get_by_label('向项目经理提问').fill(text)
        panel.get_by_role('button',name='生成阶段草稿',exact=True).click()
    def artifacts(): return page.request.get(base+'/api/tasks/'+tid+'/artifacts').json()
    # 旧草稿不能覆盖生成后新保存的同阶段版本。
    generate()
    stale=panel.get_by_role('region',name='阶段草稿').last
    expect(stale).to_contain_text('当前未进行外部检索',timeout=15000)
    post('/api/tasks/'+tid+'/artifacts', {'type':'research','content':'# 人工研究草稿\n此版本先保存，旧提案必须失效。','sourceArtifacts':[question['artifactId']]})
    stale.get_by_role('button',name='确认保存草稿').click()
    expect(stale.get_by_role('alert')).to_be_visible()
    assert len([a for a in artifacts() if a['type']=='research'])==1
    # 非法模型输出和主动取消都不能留下可确认卡片或正式工件。
    generate('离线验收：非法阶段')
    expect(panel.get_by_text('草稿未通过结构或安全校验',exact=False)).to_be_visible(timeout=15000)
    generate('离线验收：取消阶段')
    panel.get_by_role('button',name='停止回复').click()
    expect(panel.get_by_text('本轮回复已停止。')).to_be_visible(timeout=15000)
    assert panel.get_by_role('region',name='阶段草稿').count()==1
    generated=[]
    for index,(stage,label,next_stage,next_label) in enumerate([
        ('research','研究分析','design','方案设计'),('design','方案设计','structure','结构拆解'),('structure','结构拆解','plan','执行计划'),('plan','执行计划','implement','开发执行')]):
        generate()
        expect(panel.get_by_role('region',name='阶段草稿')).to_have_count(index+2,timeout=15000)
        card = panel.get_by_role('region',name='阶段草稿').last
        expect(card).to_contain_text('当前未进行外部检索',timeout=15000)
        assert len([a for a in artifacts() if a['type']==stage]) == (1 if index==0 else 0)
        if index == 0:
            for width in (375,768,1024,1440):
                page.set_viewport_size({'width':width,'height':1100})
                assert page.locator('body').evaluate('node=>node.scrollWidth<=innerWidth'),width
                panel.screenshot(path=str(Path(args.screenshots)/f'stage-draft-{width}.png'),animations='disabled')
            page.set_viewport_size({'width':1440,'height':1100})
            def lose(route):
                response=route.fetch()
                assert response.status==201
                route.fulfill(status=503,content_type='application/json',body='{"code":"CONTROL_PLANE_UNAVAILABLE"}')
            page.route('**/stage-drafts/accept',lose,times=1)
            card.get_by_role('button',name='确认保存草稿').click()
            expect(card.get_by_role('alert')).to_be_visible()
            assert len([a for a in artifacts() if a['type']==stage])==2
        card.get_by_role('button',name='确认保存草稿').click()
        expect(card).to_contain_text('已保存，等待审批')
        saved=sorted([a for a in artifacts() if a['type']==stage],key=lambda a:a['version'])
        assert len(saved)==(2 if index==0 else 1) and saved[-1]['reviewState']=='pending' and saved[-1]['status']=='draft', (stage,saved)
        generated.append(saved[-1]['artifactId'])
        if index==0:
            panel=chat()
            card=panel.get_by_role('region',name='阶段草稿').last
            card.get_by_role('button',name='确认保存草稿').click()
            expect(card).to_contain_text('已保存，等待审批')
            assert len([a for a in artifacts() if a['type']==stage])==2
        card.get_by_role('button',name='进入草稿审批').click()
        expect(page.get_by_role('heading',name='审阅'+label+'。')).to_be_visible()
        expect(page.get_by_role('region',name='交付物正文')).to_contain_text('当前未进行外部检索')
        page.get_by_role('button',name='批准'+label,exact=True).click()
        expect(page).to_have_url(base+'/#/')
        page.get_by_label('关注项目').select_option(project['id'])
        advance = page.locator('.product-decision-card').filter(has=page.get_by_role('heading',name='推进退款进度阶段草稿',exact=True))
        expect(advance).to_be_visible()
        advance.get_by_role('button',name='处理此事项').click()
        page.get_by_role('button',name='推进至'+next_label,exact=True).click()
        expect(page).to_have_url(base+'/#/')
        if next_stage!='implement': panel=chat()
    state=page.request.get(base+'/api/console/state').json()
    assert next(t for t in state['tasks'] if t['id']==tid)['stage']=='implement'
    assert not [s for s in state['sessions'] if s['taskId']==tid]
    assert not errors,errors
    print(json.dumps({'result':'passed','projectId':project['id'],'taskId':tid,'artifacts':generated,'widths':[375,768,1024,1440],'pageErrors':errors,'paidModelCalls':0},ensure_ascii=False))
    browser.close()
