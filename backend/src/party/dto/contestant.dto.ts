import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';

export const CONTESTANT_AFFILIATIONS = ['OWN_PARTY', 'OPPOSING_PARTY', 'INDEPENDENT'] as const;
export type ContestantAffiliationInput = (typeof CONTESTANT_AFFILIATIONS)[number];

export class CreateContestantDto {
  @IsString()
  @IsNotEmpty()
  contestId: string;

  @IsString()
  @IsNotEmpty()
  displayName: string;

  @IsIn(CONTESTANT_AFFILIATIONS)
  affiliation: ContestantAffiliationInput;

  @ValidateIf((dto: CreateContestantDto) => dto.affiliation === 'OPPOSING_PARTY')
  @IsString()
  @IsNotEmpty()
  partyName?: string;

  @IsOptional()
  @IsString()
  symbol?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  ballotNumber?: number;

  @ValidateIf((dto: CreateContestantDto) => dto.affiliation === 'OWN_PARTY')
  @IsString()
  @IsNotEmpty()
  candidateProfileId?: string;
}

export class UpdateContestantDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  displayName?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  partyName?: string;

  @IsOptional()
  @IsString()
  symbol?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  ballotNumber?: number;
}

export class ListContestantsQuery {
  @IsString()
  @IsNotEmpty()
  contestId: string;
}

export class PublishRosterDto {
  @IsString()
  @IsNotEmpty()
  contestId: string;

  @IsBoolean()
  confirmed: boolean;

  @IsIn(['NONE', 'FORM_33', 'OTHER'])
  sourceKind: 'NONE' | 'FORM_33' | 'OTHER';

  @IsOptional()
  @IsString()
  sourceReference?: string;

  @IsBoolean()
  completenessAcknowledged: boolean;
}

export class ReviseRosterDto {
  @IsString()
  @IsNotEmpty()
  contestId: string;
}

export class ContestantCorrectionDto {
  @IsString()
  @MinLength(8)
  reason: string;

  @IsObject()
  changes: Record<string, unknown>;
}

export class ContestantImportCorrectionDto {
  @Type(() => Number)
  @IsInt()
  row: number;

  @IsOptional()
  @IsString()
  displayName?: string;

  @IsOptional()
  @IsString()
  partyName?: string;

  @IsOptional()
  @IsString()
  symbol?: string;

  @IsOptional()
  @IsString()
  ballotNumber?: string;

  @IsOptional()
  @IsString()
  constituencyCode?: string;

  @IsOptional()
  @IsBoolean()
  remove?: boolean;
}

export class ConfirmContestantImportDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ContestantImportCorrectionDto)
  rows?: ContestantImportCorrectionDto[];
}
