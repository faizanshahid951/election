import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsEmail, IsNotEmpty, IsOptional, IsString, IsUUID, ValidateIf, ValidateNested } from 'class-validator';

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
