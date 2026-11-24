import { IsEmail, IsNotEmpty, IsOptional, IsString, MinLength } from 'class-validator';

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

  @IsString()
  @IsNotEmpty()
  @MinLength(8)
  adminPassword: string;
}

export class UpdatePartyStatusDto {
  @IsString()
  @IsNotEmpty()
  status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
}
