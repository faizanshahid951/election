import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { memoryStorage } from "multer";
import type { Response } from "express";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { Roles } from "../common/decorators/roles.decorator";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { TenantScopeGuard } from "../common/guards/tenant-scope.guard";
import { BulkImportService } from "./bulk-import.service";
import { RegistryService } from "./registry.service";
import {
  AssignmentInput,
  ContestEdit,
  ContestInput,
  ElectionEdit,
  ElectionInput,
  ReopenElectionInput,
  CatalogRecordEdit,
  CatalogRecordInput,
  ElectionTypeEdit,
  ElectionTypeInput,
  LifecycleInput,
  RegistryQuery,
  SeatBatchInput,
  SeatEdit,
  SeatInput,
  ImportConfirmDto,
} from "./registry.dto";

@ApiTags("Election management")
@ApiBearerAuth()
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard, TenantScopeGuard)
@Roles("SUPER_ADMIN", "PARTY_ADMIN", "CANDIDATE")
export class RegistryController {
  constructor(private registry: RegistryService, private bulk: BulkImportService) {}

  @Get("imports/:module/template")
  @Roles("SUPER_ADMIN", "PARTY_ADMIN")
  template(@Param("module") module: string, @Res() res: Response) {
    const csv = this.bulk.template(module);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${module}-template.csv"`);
    res.send(csv);
  }

  @Post("imports/:module/preview")
  @Roles("SUPER_ADMIN", "PARTY_ADMIN")
  @UseInterceptors(FileInterceptor("file", { storage: memoryStorage(), limits: { fileSize: 30 * 1024 * 1024 } }))
  preview(@CurrentUser() user, @Param("module") module: string, @UploadedFile() file: { originalname: string; buffer: Buffer }) {
    return this.bulk.preview(user, module, file);
  }

  @Post("imports/:module/confirm")
  @Roles("SUPER_ADMIN", "PARTY_ADMIN")
  confirmRows(@CurrentUser() user, @Param("module") module: string, @Body() body: ImportConfirmDto) {
    return this.bulk.confirmRows(user, module, body.rows as Record<string, string>[], body.officialTotal);
  }

  @Post("imports/:module")
  @Roles("SUPER_ADMIN", "PARTY_ADMIN")
  @UseInterceptors(FileInterceptor("file", { storage: memoryStorage(), limits: { fileSize: 30 * 1024 * 1024 } }))
  commit(@CurrentUser() user, @Param("module") module: string, @UploadedFile() file: { originalname: string; buffer: Buffer }) {
    return this.bulk.commit(user, module, file);
  }

  @Get("imports/results")
  @Roles("SUPER_ADMIN", "PARTY_ADMIN")
  importedResults(@CurrentUser() user) {
    return this.bulk.listResults(user);
  }

  @Get("elections")
  listElection(@CurrentUser() user, @Query() query: RegistryQuery) {
    return this.registry.elections(user, query);
  }

  @Get("elections/:id")
  getElection(@CurrentUser() user, @Param("id") id: string) {
    return this.registry.detail(this.registry.elections(user, new RegistryQuery(), id));
  }

  @Post("elections")
  @Roles("SUPER_ADMIN")
  createElection(@CurrentUser() user, @Body() input: ElectionInput) {
    return this.registry.saveElection(user, input);
  }

  @Patch("elections/:id")
  @Roles("SUPER_ADMIN")
  updateElection(@CurrentUser() user, @Body() input: ElectionEdit, @Param("id") id: string) {
    return this.registry.saveElection(user, input, id);
  }

  @Get("constituencies")
  listSeat(@CurrentUser() user, @Query() query: RegistryQuery) {
    return this.registry.seats(user, query);
  }

  @Get("constituencies/:id")
  getSeat(@CurrentUser() user, @Param("id") id: string) {
    return this.registry.detail(this.registry.seats(user, new RegistryQuery(), id));
  }

  @Post("constituencies")
  @Roles("SUPER_ADMIN")
  createSeat(@CurrentUser() user, @Body() input: SeatInput) {
    return this.registry.saveSeat(user, input);
  }

  @Post("constituencies/batch")
  @Roles("SUPER_ADMIN")
  createSeats(@CurrentUser() user, @Body() input: SeatBatchInput) {
    return this.registry.saveSeats(user, input.constituencies);
  }

  @Patch("constituencies/:id")
  @Roles("SUPER_ADMIN")
  updateSeat(@CurrentUser() user, @Body() input: SeatEdit, @Param("id") id: string) {
    return this.registry.saveSeat(user, input, id);
  }

  @Get("contests")
  listContest(@CurrentUser() user, @Query() query: RegistryQuery) {
    return this.registry.contests(user, query);
  }

  @Get("contests/:id")
  getContest(@CurrentUser() user, @Param("id") id: string) {
    return this.registry.detail(this.registry.contests(user, new RegistryQuery(), id));
  }

  @Post("contests")
  @Roles("SUPER_ADMIN")
  createContest(@CurrentUser() user, @Body() input: ContestInput) {
    return this.registry.saveContest(user, input);
  }

  @Patch("contests/:id")
  @Roles("SUPER_ADMIN")
  updateContest(@CurrentUser() user, @Body() input: ContestEdit, @Param("id") id: string) {
    return this.registry.saveContest(user, input, id);
  }

  @Get("candidates")
  listCandidate(@CurrentUser() user, @Query() query: RegistryQuery) {
    return this.registry.candidates(user, query);
  }

  @Get("candidates/:id")
  getCandidate(@CurrentUser() user, @Param("id") id: string) {
    return this.registry.detail(this.registry.candidates(user, new RegistryQuery(), id));
  }

  @Patch("elections/:id/status")
  @Roles("SUPER_ADMIN")
  lifecycle(@CurrentUser() user, @Param("id") id: string, @Body() input: LifecycleInput) {
    return this.registry.lifecycle(user, id, input.status);
  }

  @Post("elections/:id/reopen")
  @Roles("SUPER_ADMIN")
  reopen(@CurrentUser() user, @Param("id") id: string, @Body() input: ReopenElectionInput) {
    return this.registry.reopen(user, id, input.reason);
  }

  @Delete("elections/:id")
  @ApiOperation({ summary: "Archive an election and retain all associated records" })
  @Roles("SUPER_ADMIN")
  archive(@CurrentUser() user, @Param("id") id: string) {
    return this.registry.lifecycle(user, id, "ARCHIVED");
  }

  @Get("election-categories")
  @Roles("SUPER_ADMIN")
  listCategories() {
    return this.registry.categories();
  }

  @Get("assembly-bodies")
  @Roles("SUPER_ADMIN")
  listAssemblies() {
    return this.registry.assemblies();
  }

  @Post("election-categories")
  @Roles("SUPER_ADMIN")
  createCategory(@CurrentUser() user, @Body() input: CatalogRecordInput) {
    return this.registry.createCategory(user, input);
  }

  @Patch("election-categories/:id")
  @Roles("SUPER_ADMIN")
  updateCategory(@CurrentUser() user, @Param("id") id: string, @Body() input: CatalogRecordEdit) {
    return this.registry.updateCategory(user, id, input);
  }

  @Post("assembly-bodies")
  @Roles("SUPER_ADMIN")
  createAssembly(@CurrentUser() user, @Body() input: CatalogRecordInput) {
    return this.registry.createAssembly(user, input);
  }

  @Patch("assembly-bodies/:id")
  @Roles("SUPER_ADMIN")
  updateAssembly(@CurrentUser() user, @Param("id") id: string, @Body() input: CatalogRecordEdit) {
    return this.registry.updateAssembly(user, id, input);
  }

  @Get("election-types")
  @Roles("SUPER_ADMIN")
  listElectionTypes() {
    return this.registry.electionTypes();
  }

  @Post("election-types")
  @Roles("SUPER_ADMIN")
  createElectionType(@CurrentUser() user, @Body() input: ElectionTypeInput) {
    return this.registry.createElectionType(user, input.name);
  }

  @Patch("election-types/:id")
  @Roles("SUPER_ADMIN")
  updateElectionType(@CurrentUser() user, @Param("id") id: string, @Body() input: ElectionTypeEdit) {
    return this.registry.updateElectionType(user, id, input);
  }

  @Delete("election-types/:id")
  @Roles("SUPER_ADMIN")
  deleteElectionType(@CurrentUser() user, @Param("id") id: string) {
    return this.registry.deleteElectionType(user, id);
  }

  @Patch("candidates/:id/assignment")
  @Roles("PARTY_ADMIN")
  assign(@CurrentUser() user, @Param("id") id: string, @Body() input: AssignmentInput) {
    return this.registry.assign(user, id, input);
  }
}
