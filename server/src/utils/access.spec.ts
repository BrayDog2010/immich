import { Permission } from 'src/enum.js';
import { checkAccess } from 'src/utils/access.js';
import { newAccessRepositoryMock } from 'test/repositories/access.repository.mock.js';
import { factory } from 'test/small.factory.js';

describe('checkAccess', () => {
  describe('photos of the Family account', () => {
    const ids = new Set(['family-photo']);

    it.each([Permission.AssetDelete, Permission.AssetUpdate, Permission.AssetShare, Permission.AssetEditCreate])(
      'should give an admin %s like the owner',
      async (permission) => {
        const access = newAccessRepositoryMock();
        access.asset.checkFamilyAccess.mockResolvedValue(ids);

        await expect(
          checkAccess(access as never, { auth: factory.auth({ user: { isAdmin: true } }), permission, ids }),
        ).resolves.toEqual(ids);
      },
    );

    it.each([Permission.AssetDelete, Permission.AssetUpdate, Permission.AssetShare])(
      'should not give other users %s',
      async (permission) => {
        const access = newAccessRepositoryMock();
        access.asset.checkFamilyAccess.mockResolvedValue(ids);

        await expect(
          checkAccess(access as never, { auth: factory.auth({ user: { isAdmin: false } }), permission, ids }),
        ).resolves.toEqual(new Set());
      },
    );

    it.each([Permission.AssetRead, Permission.AssetView, Permission.AssetDownload])(
      'should let every user %s',
      async (permission) => {
        const access = newAccessRepositoryMock();
        access.asset.checkFamilyAccess.mockResolvedValue(ids);

        await expect(
          checkAccess(access as never, { auth: factory.auth({ user: { isAdmin: false } }), permission, ids }),
        ).resolves.toEqual(ids);
      },
    );
  });
});
