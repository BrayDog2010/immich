import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint, HistoryBuilder } from 'src/decorators.js';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import { FamilyStatusResponseDto } from 'src/dtos/family.dto.js';
import { ApiTag } from 'src/enum.js';
import { Auth, Authenticated } from 'src/middleware/auth.guard.js';
import { FamilyService } from 'src/services/family.service.js';

@ApiTags(ApiTag.Family)
@Controller('family')
export class FamilyController {
  constructor(private service: FamilyService) {}

  @Get()
  @Endpoint({
    summary: 'Get family folder status',
    description:
      'Get the family folder sync schedule, the result of the last sync, and whether your photos are included.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  @Authenticated()
  getFamilyStatus(@Auth() auth: AuthDto): Promise<FamilyStatusResponseDto> {
    return this.service.getStatus(auth);
  }
}
