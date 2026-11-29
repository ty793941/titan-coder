import { Body, Controller, Get, Headers, Inject, Param, Post } from '@nestjs/common';
import { authenticateConsole } from '../../common/console-auth.js';
import { StageDraftsService } from './stage-drafts.service.js';

@Controller('/api/projects/:projectId/tasks/:taskId/stage-drafts')
export class StageDraftsController {
  constructor(@Inject(StageDraftsService) private readonly drafts: StageDraftsService) {}

  @Get('/context')
  context(@Param('projectId') projectId: string, @Param('taskId') taskId: string, @Headers('authorization') authorization?: string) {
    authenticateConsole(authorization);
    return this.drafts.context(projectId, taskId);
  }

  @Post('/accept')
  accept(@Param('projectId') projectId: string, @Param('taskId') taskId: string, @Body() body: unknown, @Headers('authorization') authorization?: string) {
    authenticateConsole(authorization);
    return this.drafts.accept(projectId, taskId, body);
  }
}
