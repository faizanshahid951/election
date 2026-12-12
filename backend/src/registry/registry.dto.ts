import { Type, Transform } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  Equals,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  Matches,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional, PartialType, OmitType } from "@nestjs/swagger";
import { ElectionStatus } from "@prisma/client";

export class ElectionTypeInput {
  @ApiProperty() @IsString() @Matches(/\S/) @MaxLength(80) name: string;
}
export class ElectionTypeEdit {
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(/\S/) @MaxLength(80) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}
export class CatalogRecordInput {
  @ApiProperty() @IsString() @Matches(/^[A-Za-z0-9_-]+$/) @MaxLength(16) code: string;
  @ApiProperty() @IsString() @Matches(/\S/) @MaxLength(120) name: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MaxLength(500)
  description?: string;
}
export class CatalogRecordEdit {
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(/^[A-Za-z0-9_-]+$/) @MaxLength(16) code?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(/\S/) @MaxLength(120) name?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MaxLength(500)
  description?: string;
}
export class ElectionInput {
  @ApiProperty() @IsString() @Matches(/\S/) title: string;
  @ApiProperty()
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @Matches(/^[A-Za-z0-9_-]+$/)
  @MaxLength(32)
  code: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @IsUUID("4", { each: true })
  typeIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(/^[A-Za-z0-9_-]+$/) categoryCode?: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  assemblyCodes?: string[];
  @ApiProperty() @IsDateString() date: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MaxLength(2000)
  description?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isSynthetic?: boolean;
}
export class ElectionEdit extends PartialType(OmitType(ElectionInput, ["isSynthetic"])) {}
export class ReopenElectionInput {
  @ApiProperty()
  @IsString()
  @MaxLength(500)
  @Matches(/\S/, { message: "A reopening reason is required." })
  reason: string;
  @ApiProperty()
  @IsBoolean()
  @Equals(true, { message: "Confirm reopening before this election can be opened." })
  confirm: boolean;
}
export class LifecycleInput {
  @ApiProperty({ enum: ElectionStatus }) @IsEnum(ElectionStatus) status: ElectionStatus;
}
export class SeatInput {
  @ApiProperty() @IsString() @IsNotEmpty() electionId: string;
  @ApiProperty() @IsString() @Matches(/\S/) code: string;
  @ApiProperty() @IsString() @Matches(/\S/) name: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID("4") electionTypeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(/\S/) assemblyCode?: string;
  @ApiProperty() @IsString() @Matches(/\S/) province: string;
  @ApiProperty() @IsString() @Matches(/\S/) district: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) registeredVoters: number;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(({ value }) => (value === "" ? null : value))
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  maleRegisteredVoters?: number | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(({ value }) => (value === "" ? null : value))
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  femaleRegisteredVoters?: number | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(({ value }) => (value === "" ? null : value))
  @IsString()
  @MaxLength(2000)
  extentOfConstituency?: string | null;
}
export class SeatEdit extends PartialType(OmitType(SeatInput, ["electionId", "registeredVoters"])) {
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) registeredVoters?: number;
}
export class SeatBatchInput {
  @ApiProperty({ type: [SeatInput] })
  @ValidateNested({ each: true })
  @Type(() => SeatInput)
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  constituencies: SeatInput[];
}
export class ContestInput {
  @ApiProperty() @IsString() @IsNotEmpty() constituencyId: string;
  @ApiProperty() @IsString() @Matches(/\S/) contestTitle: string;
}
export class ContestEdit extends OmitType(ContestInput, ["constituencyId"]) {}
export class AssignmentInput {
  @ApiProperty() @IsString() @IsNotEmpty() contestId: string;
}
export class RegistryQuery {
  @ApiPropertyOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @ApiPropertyOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 20;
  @ApiPropertyOptional() @IsOptional() @IsString() search?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() electionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() constituencyId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() electionType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() province?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() district?: string;
}

class ImportConfirmRowDto {
  @IsOptional() @IsString() type_code?: string;
  @IsOptional() @IsString() type_name?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() category_code?: string;
  @IsOptional() @IsString() category_name?: string;
  @IsOptional() @IsString() assembly_code?: string;
  @IsOptional() @IsString() assembly_name?: string;
  @IsOptional() @IsString() source_reference?: string;
  @IsOptional() @IsString() party_code?: string;
  @IsOptional() @IsString() short_name?: string;
  @IsOptional() @IsString() full_name?: string;
  @IsOptional() @IsString() election_symbol?: string;
  @IsOptional() @IsString() party_head?: string;
  @IsOptional() @IsString() needs_review?: string;
  @IsOptional() @IsString() election_code?: string;
  @IsOptional() @IsString() title?: string;
  @IsOptional() @IsString() election_category?: string;
  @IsOptional() @IsString() election_date?: string;
  @IsOptional() @IsString() year?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() constituency_code?: string;
  @IsOptional() @IsString() constituency_name?: string;
  @IsOptional() @IsString() province?: string;
  @IsOptional() @IsString() district?: string;
  @IsOptional() @IsString() male_registered_voters?: string;
  @IsOptional() @IsString() female_registered_voters?: string;
  @IsOptional() @IsString() registered_voters?: string;
  @IsOptional() @IsString() extent_of_constituency?: string;
  @IsOptional() @IsString() station_no?: string;
  @IsOptional() @IsString() station_name?: string;
  @IsOptional() @IsString() gender_type?: string;
  @IsOptional() @IsString() male_voters?: string;
  @IsOptional() @IsString() female_voters?: string;
  @IsOptional() @IsString() total_assigned_voters?: string;
  @IsOptional() @IsString() candidate_name?: string;
  @IsOptional() @IsString() valid_votes?: string;
  @IsOptional() @IsString() position?: string;
}

export class ImportConfirmDto {
  @IsArray()
  @ArrayMaxSize(5000)
  @ValidateNested({ each: true })
  @Type(() => ImportConfirmRowDto)
  rows: ImportConfirmRowDto[];

  @IsOptional()
  @IsInt()
  @Min(0)
  officialTotal?: number | null;
}
