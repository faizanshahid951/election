import { IsEmail, IsNotEmpty, IsOptional, IsString, IsUUID } from 'class-validator';

export class CreateAgentDto {
  @IsString()
  @IsNotEmpty()
  fullName: string;

  @IsEmail()
  email: string;

  @IsString()
  @IsOptional()
  phone?: string;

  @IsString()
  @IsNotEmpty()
  pollingStationId: string;

  @IsUUID()
  @IsOptional()
  contestId?: string;
}

export class InviteAgentDto {
  @IsString()
  @IsNotEmpty()
  emailOrPhone: string;

  @IsString()
  @IsNotEmpty()
  pollingStationId: string;

  @IsString()
  @IsNotEmpty()
  contestId: string;
}
