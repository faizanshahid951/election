import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsBoolean, IsEmail, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, ValidateIf, ValidateNested } from 'class-validator';

export class ApproveCandidateDto {
  @IsString()
  @IsOptional()
  contestId?: string;

  @IsString()
  @IsOptional()
  electoralSymbol?: string;
}

export class InviteCandidateDto {
  @IsString()
  @IsNotEmpty()
  fullName: string;

  @IsEmail()
  email: string;

  @IsString()
  @IsNotEmpty()
  phone: string;

  @IsString()
  @IsNotEmpty()
  contestId: string;

  @IsString()
  @IsOptional()
  electoralSymbol?: string;
}

export class RejectCandidateDto {
  @IsString()
  @IsNotEmpty()
  rejectionReason: string;
}

export class CreateCandidateConstituencyDto {
  @IsUUID('4')
  constituencyId: string;

  @IsUUID('4')
  electionTypeId: string;
}

export class CreateCandidateDto {
  @IsString()
  @IsNotEmpty()
  fullName: string;

  @IsEmail()
  email: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsString()
  @IsNotEmpty()
  electionId: string;

  @IsOptional()
  @IsUUID('4')
  electionTypeId?: string;

  @IsOptional()
  @IsString()
  contestId?: string;

  @IsOptional()
  @IsString()
  constituencyId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateCandidateConstituencyDto)
  constituencies?: CreateCandidateConstituencyDto[];
}

export class UpdateCandidateDto {
  @IsString()
  @IsNotEmpty()
  fullName: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsUUID('4')
  electionId: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateCandidateConstituencyDto)
  constituencies: CreateCandidateConstituencyDto[];
}

export class AssignExistingCandidateDto {
  @IsOptional()
  @IsString()
  userId?: string;

  @ValidateIf((dto: AssignExistingCandidateDto) => !dto.userId)
  @IsEmail()
  email?: string;

  @IsString()
  @IsNotEmpty()
  electionId: string;

  @IsOptional()
  @IsUUID('4')
  electionTypeId?: string;

  @IsOptional()
  @IsString()
  contestId?: string;

  @IsOptional()
  @IsString()
  constituencyId?: string;
}

export class CandidateImportEmailDto {
  @Type(() => Number)
  @IsInt()
  row: number;

  @IsEmail()
  email: string;
}

export class CandidateImportCorrectionDto {
  @Type(() => Number)
  @IsInt()
  row: number;

  @IsOptional()
  @IsString()
  fullName?: string;

  @IsOptional()
  @IsString()
  partyName?: string;

  @IsOptional()
  @IsString()
  symbol?: string;

  @IsOptional()
  @IsString()
  constituencyCode?: string;

  @IsOptional()
  @IsBoolean()
  remove?: boolean;
}

export class ConfirmCandidateImportDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CandidateImportEmailDto)
  emails?: CandidateImportEmailDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CandidateImportCorrectionDto)
  rows?: CandidateImportCorrectionDto[];
}

export class InviteImportedCandidateDto {
  @IsEmail()
  email: string;
}
