import { Controller, Get, Post, UseGuards } from '@nestjs/common';
import { PERMISSIONS, SystemRole } from '@edu-center/shared';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { GroupPricingRepairService } from './group-pricing-repair.service';

/**
 * Temporary owner-only maintenance endpoints for repairing legacy mismatched group enrollment prices.
 */
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(SystemRole.OWNER)
@RequirePermissions(PERMISSIONS.SETTINGS_MANAGE)
@Controller('settings/maintenance/group-pricing-sync')
export class GroupPricingRepairController {
  constructor(private readonly repairService: GroupPricingRepairService) {}

  @Get('preview')
  async preview() {
    return this.repairService.previewRepair();
  }

  @Post('run')
  async run(@CurrentUser() actor: AuthenticatedUser) {
    return this.repairService.runRepair(actor);
  }
}
