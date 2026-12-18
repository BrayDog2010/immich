import request from 'supertest';
import { FamilyController } from 'src/controllers/family.controller.js';
import { FamilyService } from 'src/services/family.service.js';
import { ControllerContext, controllerSetup, mockBaseService } from 'test/utils.js';

describe(FamilyController.name, () => {
  let ctx: ControllerContext;
  const service = mockBaseService(FamilyService);

  beforeAll(async () => {
    ctx = await controllerSetup(FamilyController, [{ provide: FamilyService, useValue: service }]);
    return () => ctx.close();
  });

  beforeEach(() => {
    service.resetAllMocks();
    ctx.reset();
  });

  describe('GET /family', () => {
    it('should be an authenticated route', async () => {
      await request(ctx.getHttpServer()).get('/family');
      expect(ctx.authenticate).toHaveBeenCalled();
    });
  });
});
