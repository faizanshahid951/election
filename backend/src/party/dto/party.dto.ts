import { IsEmail, IsNotEmpty, IsOptional, IsString } from 'class-validator';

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
