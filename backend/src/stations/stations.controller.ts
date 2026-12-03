import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiBearerAuth, ApiConsumes, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { TenantScopeGuard } from "../common/guards/tenant-scope.guard";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { Roles } from "../common/decorators/roles.decorator";
import { Assignment, CreateStation, EditStation } from "./station.dto";
import { StationsService } from "./stations.service";
import { template } from "./station-file";
@ApiTags("Polling operations")
@ApiBearerAuth()
@Controller("polling")
@UseGuards(JwtAuthGuard, RolesGuard, TenantScopeGuard)
@Roles("SUPER_ADMIN", "PARTY_ADMIN", "CANDIDATE")
export class StationsController {
  constructor(private stations: StationsService) {}
  @Get("contests")
  @Roles("SUPER_ADMIN", "PARTY_ADMIN", "CANDIDATE", "POLLING_AGENT")
  contests(@CurrentUser() u) {
    return this.stations.contests(u);
  }
  @Get("contests/:id")
  @Roles("SUPER_ADMIN", "PARTY_ADMIN", "CANDIDATE", "POLLING_AGENT")
  workspace(@CurrentUser() u, @Param("id") id: string) {
    return this.stations.workspace(u, id);
  }
  @Post("contests/:id/stations")
  @Roles("SUPER_ADMIN")
  create(@CurrentUser() u, @Param("id") id: string, @Body() data: CreateStation) {
    return this.stations.create(u, id, data);
  }
  @Patch("contests/:id/stations/:stationId")
  @Roles("SUPER_ADMIN")
  edit(
    @CurrentUser() u,
    @Param("id") id: string,
    @Param("stationId") stationId: string,
    @Body() data: EditStation,
  ) {
    return this.stations.edit(u, id, stationId, data);
  }
  @Get("template.xlsx")
  @Roles("SUPER_ADMIN")
  async template(@Res() res) {
    res
      .type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .attachment("stations.xlsx")
      .send(await template());
  }
  @Post("contests/:id/imports")
  @Roles("SUPER_ADMIN")
  @ApiConsumes("multipart/form-data")
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: 2097152, files: 1, fields: 0, parts: 2 } }),
  )
  preview(@CurrentUser() u, @Param("id") id: string, @UploadedFile() file) {
    return this.stations.preview(u, id, file);
  }
  @Get("contests/:id/imports")
  @Roles("SUPER_ADMIN")
  history(@CurrentUser() u, @Param("id") id: string) {
    return this.stations.history(u, id);
  }
  @Post("contests/:id/imports/:batch/confirm")
  @Roles("SUPER_ADMIN")
  confirm(@CurrentUser() u, @Param("id") id: string, @Param("batch") batch: string) {
    return this.stations.confirm(u, id, batch);
  }
  @Post("contests/:id/assignments")
  @Roles("PARTY_ADMIN", "CANDIDATE")
  assign(@CurrentUser() u, @Param("id") id: string, @Body() data: Assignment) {
    return this.stations.assignment(u, id, data);
  }
  @Patch("contests/:id/assignments/:assignmentId")
  @Roles("PARTY_ADMIN", "CANDIDATE")
  move(
    @CurrentUser() u,
    @Param("id") id: string,
    @Param("assignmentId") a: string,
    @Body() data: Assignment,
  ) {
    return this.stations.assignment(u, id, data, a);
  }
  @Delete("contests/:id/assignments/:assignmentId")
  @Roles("PARTY_ADMIN", "CANDIDATE")
  remove(@CurrentUser() u, @Param("id") id: string, @Param("assignmentId") a: string) {
    return this.stations.assignment(u, id, undefined, a);
  }
}
