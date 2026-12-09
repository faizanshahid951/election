import { IsEmail, IsNotEmpty, IsOptional, IsString, IsUUID } from 'class-validator';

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

export class InvitePartyAdminDto {
  @IsString()
  @IsNotEmpty()
  adminFullName: string;

  @IsEmail()
  adminEmail: string;

  @IsString()
  @IsOptional()
  adminPhone?: string;
}

export class ResendPartyAdminDto {
  @IsUUID()
  @IsOptional()
  userId?: string;
}

export class UpdatePartyDto {
  @IsString()
  @IsNotEmpty()
  code: string;

  @IsString()
  @IsNotEmpty()
  name: string;

  @IsString()
  @IsOptional()
  officialSymbol?: string;
}

export class UpdatePartyStatusDto {
  @IsString()
  @IsNotEmpty()
  status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
}
