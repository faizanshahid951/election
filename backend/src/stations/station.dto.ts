import { PartialType } from "@nestjs/swagger";
import {
  IsEmail,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  Matches,
} from "class-validator";

export class StationFields {
  @IsString() @Matches(/\S/) @MaxLength(64) stationNumber: string;
  @IsString() @Matches(/\S/) @MaxLength(250) name: string;
  @IsString() @Matches(/\S/) @MaxLength(150) province: string;
  @IsString() @Matches(/\S/) @MaxLength(150) district: string;
  @IsOptional() @IsString() @MaxLength(150) tehsil?: string;
  @IsString() @Matches(/\S/) @MaxLength(250) area: string;
  @IsString() @Matches(/\S/) @MaxLength(1000) fullAddress: string;
  @IsOptional() @IsNumber() @Min(-90) @Max(90) latitude?: number;
  @IsOptional() @IsNumber() @Min(-180) @Max(180) longitude?: number;
  @IsOptional() @IsInt() @Min(0) @Max(2147483647) registeredVoters?: number;
}
export class CreateStation extends StationFields {
  @IsOptional() @IsUUID() electionId?: string;
  @IsOptional() @IsUUID() electionTypeId?: string;
  @IsOptional() @IsUUID() constituencyId?: string;
}
export class EditStation extends PartialType(StationFields) {}
export class ImportRow extends StationFields {
  @IsOptional() @IsEmail() @MaxLength(254) agentEmail?: string;
  @IsOptional() @IsString() @MaxLength(32) agentPhone?: string;
}
export class Assignment {
  @IsString() @IsNotEmpty() stationId: string;
  @IsString() @IsNotEmpty() userId: string;
}
