import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class ApproveCandidateDto {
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
