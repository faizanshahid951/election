import { IsNotEmpty, IsString } from 'class-validator';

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
