import { IsEmail, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CreatePartyDto {
  @IsString()
  @IsNotEmpty()
  code: string;

  @IsString()
  @IsNotEmpty()
  name: string;

  @IsString()
  @IsOptional()
  officialSymbol?: string;

  // Initial Party Admin details
  @IsString()
  @IsNotEmpty()
  adminFullName: string;

  @IsEmail()
  adminEmail: string;

  @IsString()
  @IsOptional()
  adminPhone?: string;
}

export class UpdatePartyStatusDto {
  @IsString()
  @IsNotEmpty()
  status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
}
