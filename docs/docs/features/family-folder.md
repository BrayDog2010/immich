# Family Folder

The family folder keeps a copy of every family member's photos and videos together in one folder on the server. Immich copies the files on a schedule, every 30 days by default. An admin chooses whose photos are copied.

The **Family** page sits under **Photos** in the sidebar once the family folder is turned on. It shows the photos in the family folder as a timeline, like the **Photos** page, to every user. Admins set it up in **Administration > Settings > Family Folder Settings**, which also shows the last sync and has a **Sync now** button.

## Seeing the family photos in Immich

The family folder is also an external library in Immich, called **Family**, and the **Family** page shows its photos.

- **It belongs to the family, not a person.** A special **Family** account (`family@immich.invalid`) is created on the first sync. It owns the library, which appears in **Administration > External Libraries** with the family folder as its import path. The account has no password, so nobody can log in as it, and its photos are never copied back into the family folder. It is hidden from **Administration > Users**, and Immich refuses to delete it or the Family library, because the family photos in Immich would be deleted with them.
- **Nothing is processed again.** Every copy is the same file as a photo Immich already processed, so the sync adds it to the library with that photo's data: date, place, camera details, faces, smart search, text found in the photo, and video details. Thumbnails, previews, and converted videos are linked to the existing files instead of being made again, so they use almost no extra space. No thumbnail, face, search, or metadata jobs run for the copies.
- **Admins manage it like its owner.** Admins can do everything the Family account could do with these photos: favorite and rate them, change the date, location, and description, edit them, add them to albums, share them with a link, and delete them. Deleting a family photo is always permanent, because the Trash page only shows your own photos, and it also removes the file from the family folder so the next sync does not bring it back. Archiving and moving photos to the locked folder are not offered for family photos, because they would disappear from the Family page with no way to bring them back.
- **Everyone can view it, without sharing.** Every other signed-in user can view and download the Family account's photos on the Family page. Nothing is shared through partner sharing or albums, and the photos do not appear in anyone's own timeline. Users still cannot see each other's own photos.
- **Faces are found and named like your own.** The Family account shares face recognition with the first admin, so a face in a family photo is matched to the people the admin already has, and the admin sees their names on family photos. When face recognition finds someone who is only in family photos, every admin gets that person too, so they can open the photo, click the face, and give it a name. Names belong to each account, like everywhere in Immich.
- **Searching from the Family page only searches family photos.** The search bar on the Family page says **Search family photos**, and the results show a **Family** filter. Remove that filter to search your own photos again.
- **Photos already in the folder are imported too.** Scanning the Family library, from **Administration > External Libraries** or on the library scan schedule, imports photos and videos that were already in the family folder or were put there by hand. Immich processes those like any external library: it makes thumbnails, finds faces, and indexes them for search, which can take a long time for a big folder. The copies made by the family sync are skipped, because the sync adds them with their existing data. Scans also mark files that were deleted from the folder as offline.

- **Changing the folder moves the library.** When an admin saves a new family folder path, the Family library in **Administration > External Libraries** switches to it right away and a sync starts. The sync copies the photos into the new folder and replaces the photos of the old folder on the Family page. The files in the old folder are left where they are.
- Live photos keep their video. Android motion photos show as still photos in the library, because their video is inside the photo file.
- Each photo appears once, even when several people have it.

## Set up the folder in Docker

The family folder is a path inside the `immich-server` container, `/family` by default. Mount a folder from your computer or NAS at that path, then restart the stack:

```yaml
services:
  immich-server:
    volumes:
      - ${UPLOAD_LOCATION}:/data
      - /etc/localtime:/etc/localtime:ro
      - /volume1/family:/family
```

Replace `/volume1/family` with the folder that should receive the copies. If the folder is not mounted, the sync does not write into the container. It stops and the Family page shows an error instead. The folder must be outside of the Immich upload location.

Then open **Administration > Settings > Family Folder Settings**, turn on **Family folder**, check the folder path, choose how many days to wait between syncs, choose a rename style, uncheck the people whose photos should be copied in **People not to sync**, and click **Save**. Everyone is checked at first, which means nobody is synced until you uncheck them, and people who get an Immich account later start checked too. The first sync starts right away.

The settings can also be set with the environment variables `IMMICH_CONFIG_FAMILY_ENABLED`, `IMMICH_CONFIG_FAMILY_FOLDER`, `IMMICH_CONFIG_FAMILY_INTERVAL_DAYS`, `IMMICH_CONFIG_FAMILY_RENAME_STYLE` (`number`, `letter` or `time`), `IMMICH_CONFIG_FAMILY_USE_STORAGE_TEMPLATE` and `IMMICH_CONFIG_FAMILY_SYNCED_USER_IDS` (the people who are synced, the ones that are unchecked).

## What gets copied

- Original photos and videos of every user who is unchecked in **People not to sync**, including archived ones.
- Not copied: trashed files, files in the locked folder, and offline files from external libraries.
- Live photos keep their video. The video is copied into the same folder with the same name as the photo, only the extension differs, for example `IMG_0001.HEIC` and `IMG_0001.MOV`, so apps that understand live photos pair them again.
- Android motion photos already contain their video inside the photo file, so copying the photo keeps the video. The separate video file Immich extracts from them is not copied.
- Files are sorted into `YEAR/MONTH` folders by the date the photo was taken, for example `2024/05/IMG_0001.JPG`, unless **Use the storage template** is on. It is off by default, so no files are moved until an admin turns it on.
- With **Use the storage template** on, new copies get their folders and names from the storage template in **Administration > Settings > Storage Template Settings**, the same template uploads use, so there is nothing else to fill in. With the template `{{y}}/{{MM}}/{{dd}}/{{filename}}`, a photo is copied to `2024/05/17/IMG_0001.JPG`. The template is used even when the storage template is turned off for uploads. Album names come from the albums of the person who owns the photo. The copies keep their original extension, a live photo's video goes next to its photo with the same name, and clashing names get the family folder's rename style instead of `+1`. If the template cannot be used for a photo, it goes into a `YEAR/MONTH` folder.
- With **Use the storage template** on, each sync also moves the photos that are already in the Family library to match the template, including earlier copies and photos a library scan imported. A photo is only moved when every folder above it is named like a date, such as `2004/2004_04_09`, `2024/05`, or `2022/February-03`. Photos in a folder with any other name, such as `2019/Christmas` or `Vacation 2019`, and photos directly in the family folder stay where they are. A photo also stays when the date it was taken is in a different year than its year folder, so a scanned photo with no date in `2015/2015_06_01` is not moved to the day it was scanned. Photos that Immich has not finished reading the date of yet are moved on a later sync. A live photo's video and an `.xmp` sidecar move with their photo, Immich keeps their faces, albums, and other details, and folders left empty are removed. Files Immich does not know about, like `Thumbs.db` or `.AAE` files, are not moved.
- The copy keeps the original file's modification time.

Syncs only add files. Deleting a photo in Immich, or checking someone in **People not to sync** later, does not remove files that were already copied. If a live photo was copied before its video was, the next sync adds the video next to the photo, using the photo's name.

## How names are handled

Merging several people's photos into one folder causes name clashes, because phones reuse names like `IMG_0001.JPG`. Like Synology Drive, the family folder never overwrites a file: it keeps both and renames the newer copy.

- **Same photo, several people**: a photo is identified by its content (its checksum), so a photo that several people have, for example one shared in a group chat, is copied only once.
- **Different photos with the same name**: the first file keeps its name. What is added to the next ones depends on the **Rename style** setting:

  | Rename style     | Second copy         | Third copy            |
  | ---------------- | ------------------- | --------------------- |
  | Number (default) | `IMG_0001_1.JPG`    | `IMG_0001_2.JPG`      |
  | Letter           | `IMG_0001_a.JPG`    | `IMG_0001_b.JPG`      |
  | Time taken       | `IMG_0001_1212.JPG` | `IMG_0001_1212_1.JPG` |

  The time is when the photo was taken, as hours and minutes on a 24-hour clock with nothing in between, so 9:05 PM is `2105`. When two clashing photos were taken in the same minute, a number is added after the time. After `_z`, letters continue with `_aa`, `_ab`, and so on.

- **Live photos are renamed as a pair**: if either `IMG_0001.HEIC` or `IMG_0001.MOV` is taken, both files get the same new name, like `IMG_0001_1.HEIC` and `IMG_0001_1.MOV`, so the photo and its video always match.
- **Upper and lower case**: `IMG_0001.JPG` and `img_0001.jpg` count as the same name, because Windows, macOS, and SMB shares treat them as the same file.
- **Characters Windows does not allow** (`\ / : * ? " < > |` and control characters) are replaced with `_`. Leading and trailing dots and spaces are removed, names reserved by Windows such as `CON` get a `_` added, and accented letters are stored in one consistent form so they look the same from every computer.
- **Long names** are shortened to 143 bytes, the limit of Synology encrypted shared folders, while keeping the extension and the rename suffix.

Immich records which photos it has copied in `.immich-family.json` inside the family folder. Delete that file to copy everything again on the next sync. Files that are already in the folder keep their names, and the new copies are renamed using the rename style.

## Running your own image

The family folder is not part of the official Immich images. Build the server image from this repository, for example with `docker build -f server/Dockerfile -t immich-server-family .` from the repository root, and set `image: immich-server-family` for `immich-server` in your `docker-compose.yml`.
