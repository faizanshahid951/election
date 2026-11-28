import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
  Matches,
  ValidateNested,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional, PartialType, OmitType } from "@nestjs/swagger";
import { ElectionStatus, ElectionType } from "@prisma/client";

export class ElectionInput {
  @ApiProperty() @IsString() @Matches(/\S/) title: string;
  @ApiProperty({ enum: ElectionType }) @IsEnum(ElectionType) type: ElectionType;
  @ApiProperty() @IsDateString() date: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isSynthetic?: boolean;
}
export class ElectionEdit extends PartialType(OmitType(ElectionInput, ["isSynthetic"])) {}
export class LifecycleInput {
  @ApiProperty({ enum: ElectionStatus }) @IsEnum(ElectionStatus) status: ElectionStatus;
}
export class SeatInput {
  @ApiProperty() @IsString() @IsNotEmpty() electionId: string;
  @ApiProperty() @IsString() @Matches(/\S/) code: string;
  @ApiProperty() @IsString() @Matches(/\S/) name: string;
  @ApiProperty() @IsString() @Matches(/\S/) assembly: string;
  @ApiProperty() @IsString() @Matches(/\S/) province: string;
  @ApiProperty() @IsString() @Matches(/\S/) district: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) registeredVoters?: number;
}
export class SeatEdit extends PartialType(OmitType(SeatInput, ["electionId"])) {}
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
  @ApiPropertyOptional() @IsOptional() @IsString() assembly?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() province?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() district?: string;
}
