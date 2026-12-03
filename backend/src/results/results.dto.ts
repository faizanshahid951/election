import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class VoteLineDto {
  @ApiProperty()
  @IsUUID()
  contestCandidateId: string;

  @ApiProperty()
  @IsInt()
  @Min(0)
  votesReceived: number;
}

export class SubmitResultDto {
  @ApiProperty()
  @IsUUID()
  pollingStationId: string;

  @ApiProperty()
  @IsUUID()
  contestId: string;

  @ApiProperty()
  @IsString()
  @MinLength(8)
  idempotencyKey: string;

  @ApiProperty()
  @IsInt()
  @Min(0)
  totalBallotsCast: number;

  @ApiProperty()
  @IsInt()
  @Min(0)
  validBallots: number;

  @ApiProperty()
  @IsInt()
  @Min(0)
  rejectedBallots: number;

  @ApiProperty({ type: [VoteLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => VoteLineDto)
  votes: VoteLineDto[];
}

export class SubmitPartyCandidateVotesDto {
  @ApiProperty()
  @IsUUID()
  assignmentId: string;

  @ApiProperty()
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  @Type(() => Number)
  votesReceived: number;

  @ApiProperty()
  @IsString()
  @MinLength(8)
  idempotencyKey: string;
}

export class IncrementPartyCandidateVotesDto {
  @ApiProperty()
  @IsUUID()
  assignmentId: string;

  @ApiProperty({ description: 'Newly counted votes to add to the current provisional total.' })
  @IsInt()
  @Min(1)
  @Max(100_000_000)
  @Type(() => Number)
  votesAdded: number;

  @ApiProperty()
  @IsString()
  @MinLength(8)
  idempotencyKey: string;
}

export class ContestantAdditionDto {
  @ApiProperty()
  @IsUUID()
  contestantId: string;

  @ApiProperty({ description: 'Newly counted votes for this contestant. Zero adds nothing and does not reset the total.' })
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  @Type(() => Number)
  votesAdded: number;
}

export class AddContestantVotesDto {
  @ApiProperty()
  @IsUUID()
  assignmentId: string;

  @ApiProperty({ type: [ContestantAdditionDto] })
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ContestantAdditionDto)
  additions: ContestantAdditionDto[];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  expectedVersion?: number;

  @ApiProperty()
  @IsString()
  @MinLength(8)
  idempotencyKey: string;
}

export class AcceptCumulativeFinalDto {
  @ApiProperty()
  @IsUUID()
  assignmentId: string;

  @ApiProperty()
  @IsUUID()
  expectedResultId: string;

  @ApiProperty()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  expectedVersion: number;

  @ApiProperty()
  @IsString()
  @MinLength(8)
  idempotencyKey: string;
}

export class CompleteCountingDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  assignmentId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  stationId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  contestId?: string;

  @ApiProperty()
  @IsUUID()
  expectedResultId: string;

  @ApiProperty()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  expectedVersion: number;
}

export class CorrectContestantCountDto {
  @ApiProperty()
  @IsUUID()
  assignmentId: string;

  @ApiProperty()
  @IsUUID()
  contestantId: string;

  @ApiProperty()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  expectedVersion: number;

  @ApiProperty()
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  @Type(() => Number)
  correctedVotes: number;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  reason: string;

  @ApiProperty()
  @IsString()
  @MinLength(8)
  idempotencyKey: string;
}

export class RequestFinalCorrectionDto {
  @ApiProperty()
  @IsUUID()
  assignmentId: string;

  @ApiProperty()
  @IsUUID()
  contestantId: string;

  @ApiProperty()
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  @Type(() => Number)
  correctedVotes: number;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  reason: string;

  @ApiProperty()
  @IsString()
  @MinLength(8)
  idempotencyKey: string;
}

export class Form45FiguresDto {
  @ApiProperty()
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  @Type(() => Number)
  validVotes: number;

  @ApiProperty()
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  @Type(() => Number)
  excludedVotes: number;

  @ApiProperty()
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  @Type(() => Number)
  votesPolled: number;
}

export class CorrectPartyCandidateVotesDto {
  @ApiProperty()
  @IsUUID()
  assignmentId: string;

  @ApiProperty()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  expectedVersion: number;

  @ApiProperty()
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  @Type(() => Number)
  votesReceived: number;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  reason: string;

  @ApiProperty()
  @IsString()
  @MinLength(8)
  idempotencyKey: string;
}

export class StationResultLineDto {
  @ApiProperty()
  @IsUUID()
  contestantId: string;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  votes?: number | null;
}

export class SaveStationResultDraftDto {
  @ApiProperty()
  @IsUUID()
  assignmentId: string;

  @ApiProperty({ type: [StationResultLineDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StationResultLineDto)
  entries: StationResultLineDto[];
}

export class StationResultCheckDto extends SaveStationResultDraftDto {
  @ApiProperty()
  @IsUUID()
  rosterVersionId: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  @Type(() => Number)
  form45ValidVotes?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  @Type(() => Number)
  form45ExcludedVotes?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  @Type(() => Number)
  form45VotesPolled?: number;
}

export class ConfirmStationResultDto extends StationResultCheckDto {
  @ApiProperty()
  @IsString()
  @MinLength(8)
  idempotencyKey: string;
}

export class ReviewResultDto {
  @ApiProperty({ enum: ['VERIFIED', 'DISPUTED'] })
  @IsIn(['VERIFIED', 'DISPUTED'])
  status: 'VERIFIED' | 'DISPUTED';

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class CorrectResultDto extends SubmitResultDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  expectedVersion: number;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  reason: string;
}
