import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsString,
  IsUUID,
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

export class ReviewResultDto {
  @ApiProperty({ enum: ['VERIFIED', 'DISPUTED'] })
  @IsIn(['VERIFIED', 'DISPUTED'])
  status: 'VERIFIED' | 'DISPUTED';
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
