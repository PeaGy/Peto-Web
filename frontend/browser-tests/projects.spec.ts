import { test, expect, type Page } from '@playwright/test';
import { mockPeto, openSidebar, noPageOverflow, title } from './fixtures';

async function projectsFixture(page:Page) {
  const chat=await mockPeto(page);
  const state={projects:[{id:'P',name:'Báo cáo phần mềm',created_at:1,updated_at:2}],assigned:null as string|null,sent:null as Record<string,unknown>|null,creates:0,moveFailures:0,conversationTitle:title,deleted:false};
  await page.route('**/api/**',async route=>{
    const request=route.request(),url=new URL(request.url()),path=url.pathname,method=request.method();
    const json=(value:unknown)=>route.fulfill({json:value});
    if(path==='/api/projects') {
      if(method==='POST') {state.creates++;const project={created_at:1,updated_at:2,id:'NEW',name:request.postDataJSON().name};state.projects.push(project);return json(project);}
      return json({projects:state.projects});
    }
    const projectPath=path.match(/^\/api\/projects\/([^/]+)$/);
    if(projectPath) {
      const project=state.projects.find(p=>p.id===projectPath[1])!;
      if(method==='PATCH') {Object.assign(project,request.postDataJSON());return json({updated:true});}
      if(method==='DELETE') {state.projects=state.projects.filter(p=>p!==project);if(state.assigned===project.id)state.assigned=null;return json({deleted:true});}
      return json(project);
    }
    if(path==='/api/conversations') {
      const project=url.searchParams.get('project_id');
      const conversations=state.deleted ? [] : [{id:'A',title:state.conversationTitle,created_at:1,updated_at:2,message_count:chat.messages.length,title_state:'generated',project_id:state.assigned}];
      return json({has_more:false,conversations:conversations.filter(c=>project ? c.project_id===project : !url.searchParams.has('unassigned') || !c.project_id)});
    }
    if(path==='/api/conversations/A' && method==='PATCH') {
      const change=request.postDataJSON();
      if('project_id' in change) {
        if(state.moveFailures>0){state.moveFailures--;return route.fulfill({status:500,json:{detail:'Chưa chuyển được hội thoại. Thử lại nhé.'}});}
        state.assigned=change.project_id;
      }
      if('title' in change)state.conversationTitle=change.title;
      return json({updated:true});
    }
    if(path==='/api/conversations/A' && method==='DELETE') {state.deleted=true;return json({deleted:true});}
    if(path==='/api/conversations/A/messages') return json({messages:chat.messages,project_id:state.assigned,persona:'assistant'});
    if(path==='/api/chat') state.sent=request.postDataJSON();
    return route.fallback();
  });
  return state;
}

/** Thanh bên → Dự án → bấm một dự án. */
async function openProject(page:Page,name:string) {
  await openSidebar(page);
  await page.locator('.app-nav').getByRole('button',{name:'Dự án',exact:true}).click();
  await page.locator('.hub-list').getByRole('button',{name:new RegExp(`^${name}`)}).click();
  await expect(page.getByRole('heading',{name,exact:true})).toBeVisible();
  return page.getByRole('main',{name:`Dự án ${name}`});
}

test('ô nhắn điện thoại giữ một hàng thao tác và mở đúng dự án từ bảng dưới', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile');
  const state = await projectsFixture(page);
  await page.goto('/');
  const composer = page.getByLabel('Nhắn cho Peto', { exact: true });
  const project = page.getByRole('button', { name: /^Chọn dự án:/ });
  const add = page.getByRole('button', { name: 'Thêm ảnh và tùy chọn' });
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 740 });
    await expect(project).toBeVisible();
    const send = (await page.getByRole('button', { name: 'Gửi', exact: true }).boundingBox())!;
    const plus = (await add.boundingBox())!;
    expect(Math.abs((plus.y + plus.height / 2) - (send.y + send.height / 2))).toBeLessThan(2);
    expect((await project.boundingBox())!.y).toBeGreaterThanOrEqual(plus.y + plus.height);
    await noPageOverflow(page);
  }
  await add.click();
  const addSheet = page.getByRole('dialog', { name: 'Thêm', exact: true });
  await expect(addSheet).toBeVisible();
  const box = (await addSheet.boundingBox())!;
  expect(box.width).toBe(430);
  expect(box.y + box.height).toBeCloseTo(740, 0);
  await page.touchscreen.tap(25, 80);
  await expect(addSheet).toHaveCount(0);
  await composer.fill('Nháp ngoài dự án');
  await project.click();
  const sheet = page.getByRole('dialog', { name: 'Chọn dự án' });
  const search = sheet.getByRole('searchbox');
  await search.fill('không khớp');
  await search.press('Enter');
  await expect(sheet.getByText('Không tìm thấy dự án.')).toBeVisible();
  expect(state.sent).toBeNull();
  await search.fill('phần mềm');
  await sheet.getByRole('button', { name: 'Báo cáo phần mềm' }).click();
  await expect(project).toContainText('Báo cáo phần mềm');
  await project.click();
  await sheet.getByRole('button', { name: 'Ngoài dự án' }).click();
  await expect(composer).toHaveValue('Nháp ngoài dự án');
  await project.click();
  await sheet.getByRole('button', { name: /Tạo dự án mới/ }).click();
  await expect(page.getByRole('dialog', { name: 'Tạo dự án' })).toBeVisible();
});

test('chuyển chat khi chưa có dự án: tạo ngay và thử lại không tạo trùng',async({page})=>{
  const state=await projectsFixture(page);state.projects=[];state.moveFailures=1;
  await page.goto('/');await expect(page.getByLabel('Nhắn cho Peto',{exact:true})).toBeVisible();await openSidebar(page);
  await page.getByRole('button',{name:title,exact:true}).click();await openSidebar(page);
  const row=page.locator('.conversation-list .conv').first();
  await expect(row.locator('.folder-icon')).toHaveCount(0);
  await row.hover();
  await page.getByRole('button',{name:`Tùy chọn ${title}`,exact:true}).click();
  await page.getByRole('button',{name:'Chuyển vào dự án',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Chuyển hội thoại vào dự án'});
  await expect(dialog.getByText('Chưa có dự án.',{exact:false})).toBeVisible();
  await expect(dialog.getByRole('button',{name:'Tạo và chuyển'})).toBeDisabled();
  await dialog.getByLabel('Tên dự án mới').fill('Dự án đầu tiên');
  await dialog.getByRole('button',{name:'Tạo và chuyển'}).click();
  await expect(dialog.getByRole('alert')).toHaveText('Chưa chuyển được hội thoại. Thử lại nhé.');
  await expect(dialog.getByRole('combobox',{name:'Nơi lưu hội thoại'})).toHaveText('Dự án đầu tiên');
  await dialog.getByRole('button',{name:'Chuyển',exact:true}).click();
  await expect(dialog).toHaveCount(0);await expect.poll(()=>state.assigned).toBe('NEW');
  expect(state.creates).toBe(1);
  // Vẫn nằm trong Gần đây, thêm biểu tượng thư mục; và có mặt trong trang của dự án.
  await expect(row.locator('.folder-icon')).toHaveCount(1);
  const main=await openProject(page,'Dự án đầu tiên');
  await expect(main.getByRole('button',{name:new RegExp(`^${title}`)})).toBeVisible();
});

test('trong một dự án: tên dự án ở góc trái bấm về trang dự án, tệp gửi bằng đính kèm',async({page})=>{
  const state=await projectsFixture(page);state.assigned='P';
  await page.goto('/');await expect(page.getByLabel('Nhắn cho Peto',{exact:true})).toBeVisible();
  await expect(page.locator('.project-chat-name')).toHaveCount(0);
  const main=await openProject(page,'Báo cáo phần mềm');
  await main.getByRole('button',{name:new RegExp(`^${title}`)}).click();
  await expect(page).toHaveURL(/\/chat\/A$/);
  await expect(page.locator('.project-chat-name')).toHaveText('Báo cáo phần mềm');
  await expect(page.locator('.table-scroll')).toBeVisible();
  const bounds=await page.locator('.project-chat-name').boundingBox();
  const chatBounds=await page.locator('main.chat').boundingBox();
  expect(bounds!.y).toBeLessThan(70);
  expect(bounds!.x-chatBounds!.x).toBeLessThan(80);
  const panel=await page.getByRole('button',{name:'Mở khung bên phải',exact:true}).boundingBox();
  expect(panel!.x).toBeGreaterThan(bounds!.x+bounds!.width);
  await noPageOverflow(page);
  await expect(page).toHaveScreenshot('project-chat.png');
  await page.locator('.project-chat-name').click();
  await expect(page).toHaveURL(/\/projects\/P$/);
  await expect(main.getByRole('button',{name:new RegExp(`^${title}`)})).toBeVisible();
  await page.goBack();
  await page.locator('.composer input[type=file]').setInputFiles('browser-tests/yeu-cau.txt');
  await expect(page.getByRole('button',{name:'Gỡ yeu-cau.txt'})).toBeVisible();
  await page.getByLabel('Nhắn cho Peto',{exact:true}).fill('Tóm tắt yêu cầu');
  await page.getByRole('button',{name:'Gửi',exact:true}).click();
  await expect.poll(()=>state.sent?.project_id).toBe('P');
  expect(state.sent?.project_file_ids).toBeUndefined();
  expect(state.sent?.attachments).toEqual([expect.objectContaining({name:'yeu-cau.txt'})]);
  await expect(page.getByText('Câu trả lời đã được lưu đầy đủ.')).toBeVisible();
});

test('không tải trước dự án nào; mở dự án mới tải, mở lại dùng ngay dữ liệu đã có',async({page})=>{
  const state=await projectsFixture(page);state.assigned='P';
  let loads=0,release!:()=>void;
  const ready=new Promise<void>(resolve=>{release=resolve;});
  await page.route('**/api/conversations?**',async route=>{
    if(new URL(route.request().url()).searchParams.get('project_id')!=='P') return route.fallback();
    loads++;await ready;return route.fallback();
  });
  await page.goto('/');await expect(page.getByLabel('Nhắn cho Peto',{exact:true})).toBeVisible();await openSidebar(page);
  await expect(page.locator('.conversation-list .conv')).toHaveCount(1);
  expect(loads).toBe(0);
  const main=await openProject(page,'Báo cáo phần mềm');
  await expect(main.getByRole('status',{name:'Đang tải dự án'})).toBeVisible();
  release();
  const chat=main.getByRole('button',{name:new RegExp(`^${title}`)});
  await expect(chat).toBeVisible();
  await expect(main.getByRole('status')).toHaveCount(0);
  await main.getByRole('button',{name:'Dự án',exact:true}).click();
  await page.locator('.hub-list').getByRole('button',{name:/^Báo cáo phần mềm/}).click();
  await expect(chat).toBeVisible();
  expect(loads).toBe(1);
});

test('đổi tên và xóa chat ngay trên trang dự án',async({page})=>{
  const state=await projectsFixture(page);state.assigned='P';
  await page.goto('/projects/P');
  const main=page.getByRole('main',{name:'Dự án Báo cáo phần mềm'});
  await main.getByRole('button',{name:new RegExp(`^${title}`)}).hover();
  await main.getByRole('button',{name:`Tùy chọn ${title}`,exact:true}).click();
  await page.getByRole('button',{name:'Đổi tên',exact:true}).click();
  const rename=page.getByRole('dialog',{name:'Đổi tên hội thoại'});
  await rename.getByRole('textbox').fill('Chat đã đổi tên');await rename.getByRole('button',{name:'Lưu',exact:true}).click();
  await expect(main.getByRole('button',{name:/^Chat đã đổi tên/})).toBeVisible();
  await main.getByRole('button',{name:/^Chat đã đổi tên/}).hover();
  await main.getByRole('button',{name:'Tùy chọn Chat đã đổi tên',exact:true}).click();
  await page.getByRole('button',{name:'Xóa hội thoại',exact:true}).click();
  await page.getByRole('dialog',{name:'Xóa hội thoại này?'}).getByRole('button',{name:'Xóa hội thoại',exact:true}).click();
  await expect(main.getByText('Chưa có cuộc trò chuyện nào trong dự án này.')).toBeVisible();
  expect(state.deleted).toBe(true);
  await expect(page).toHaveURL(/\/projects\/P$/);
});

test('tạo dự án, đổi tên, xóa dự án vẫn giữ hội thoại',async({page})=>{
  const state=await projectsFixture(page);
  await page.goto('/projects');
  await expect(page.locator('.hub-list .hub-row')).toHaveCount(1);
  await expect(page).toHaveScreenshot('projects-page.png');
  await page.getByRole('button',{name:'Dự án mới',exact:true}).click();
  const create=page.getByRole('dialog',{name:'Tạo dự án'});
  await create.getByRole('textbox').fill('Bài tập mới');await create.getByRole('button',{name:'Lưu',exact:true}).click();
  await expect(page.locator('.project-chat-name')).toHaveText('Bài tập mới');
  await openSidebar(page);
  await page.locator('.conversation-list .conv').first().hover();
  await page.getByRole('button',{name:`Tùy chọn ${title}`,exact:true}).click();
  await page.getByRole('button',{name:'Chuyển vào dự án',exact:true}).click();
  const move=page.getByRole('dialog',{name:'Chuyển hội thoại vào dự án'});
  await move.getByRole('combobox',{name:'Nơi lưu hội thoại'}).click();await move.getByRole('option',{name:'Bài tập mới',exact:true}).click();
  await move.getByRole('button',{name:'Chuyển',exact:true}).click();
  await expect(move).toHaveCount(0);await expect.poll(()=>state.assigned).toBe('NEW');
  await openProject(page,'Bài tập mới');
  await page.getByRole('button',{name:'Tùy chọn dự án Bài tập mới'}).click();
  await page.getByRole('button',{name:'Đổi tên dự án',exact:true}).click();
  const rename=page.getByRole('dialog',{name:'Đổi tên dự án'});
  await rename.getByRole('textbox').fill('Bài tập đã đổi');await rename.getByRole('button',{name:'Lưu',exact:true}).click();
  await expect(rename).toHaveCount(0);await expect(page.getByRole('heading',{name:'Bài tập đã đổi',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Tùy chọn dự án Bài tập đã đổi'}).click();
  await page.getByRole('button',{name:'Xóa dự án',exact:true}).click();
  await page.getByRole('dialog',{name:'Xóa dự án này?'}).getByRole('button',{name:'Xóa',exact:true}).click();
  await expect.poll(()=>state.assigned).toBeNull();
  await expect(page.locator('.hub-list').getByRole('button',{name:/^Bài tập đã đổi/})).toHaveCount(0);
  await openSidebar(page);
  await expect(page.locator('.conversation-list').getByRole('button',{name:title,exact:true})).toBeVisible();
});
