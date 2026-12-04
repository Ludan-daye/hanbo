import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { AuthorizationModule } from "../authorization/authorization.module.js";
import { BindingsModule } from "../bindings/bindings.module.js";
import { ManagementModule } from "../management/management.module.js";
import { ReportsModule } from "../reports/reports.module.js";
import {
  MyTeamWorkController,
  TeamWorkController,
} from "./team-work.controller.js";
import { TeamWorkService } from "./team-work.service.js";
import { TeamWorkersService } from "./team-workers.service.js";
import { TemporaryInvitationsService } from "./temporary-invitations.service.js";

@Module({
  imports: [
    AuthModule,
    AuthorizationModule,
    BindingsModule,
    ManagementModule,
    ReportsModule,
  ],
  controllers: [TeamWorkController, MyTeamWorkController],
  providers: [TeamWorkService, TeamWorkersService, TemporaryInvitationsService],
})
export class TeamWorkModule {}
