# variadex-apps

Programs for the Variadex launcher. Every program has a folder in `apps/` and its builds are releases of this repo.
The launcher reads only `index.json`, which a GitHub Action rebuilds, so it never calls the GitHub API and is never rate-limited.

## Add a new program

1. Pick an id: lowercase letters, digits, `-` or `_` (for example `activitylarper`). It never changes.
2. Make a folder `apps/<id>/` with three files:

   | File | What |
   |---|---|
   | `app.json` | the program's details, see below |
   | `icon.png` | square PNG, 128 to 1024 px (256x256 is ideal), at most 512 KB |
   | `banner.png` | wide PNG, at least 1000 px wide and about 4:1 (1600x400 is ideal), at most 2 MB. It sits behind the title on the program page, so keep the left side calm. |

   ```json
   {
     "id": "myapp",
     "name": "My App",
     "description": "One sentence about what it does",
     "category": "Tools",
     "exe": "MyApp.exe",
     "author": {
       "name": "Your Name",
       "github": "https://github.com/yourname",
       "links": [
         { "label": "Website", "url": "https://example.com" },
         { "label": "Discord", "url": "https://discord.gg/xxxx" }
       ]
     }
   }
   ```

   - `id` must be exactly the folder name.
   - `exe` is the path of the program inside the zip: `MyApp.exe`, or `bin/MyApp.exe` if it sits in a folder.
     A zip with one top folder (`MyApp/MyApp.exe`) also works with `"exe": "MyApp.exe"`.
   - `description`, `category`, `author.github` and `author.links` are optional. Links must start with `https://`.
   - Optional for special cases: `args` (launch arguments), `asset` (which zip to pick when a release has several,
     like `"*-win64.zip"`), `prerelease: true` (offer pre-releases).
   - **No version here.** The version comes from the release tag.
3. Open a pull request. The "Check app" workflow tells you exactly what is wrong, if anything.
4. Once it is merged, publish the first release (below). The program shows up in Discover within a few minutes.

## Release a version (new program or update)

Make a release of **this** repo:

- **Tag:** `<id>-v<version>`, for example `activitylarper-v1.2.0`. The part before `-v` must be exactly the id.
  The version is `major.minor.patch` (`1.2.0`, not `1.2`); a pre-release looks like `1.3.0-beta.1`.
- **Title:** anything, for example `Activity LARPer 1.2.0`.
- **Description:** the release notes (Markdown). The launcher shows them on the program page.
- **Asset:** one `.zip` of the program.

The "Build index" workflow runs on every release and the launcher offers the update to everyone who has the program.
Editing or deleting a release rebuilds the index too.

## Change a program's details, icon or banner

Edit the files in `apps/<id>/` in a pull request. Nothing else is needed; the index is rebuilt after the merge.

## Don't

- Don't edit `index.json` by hand; the bot overwrites it (and pull requests that touch it fail the check).
- Don't rename an app folder: the id is how the launcher knows which installed program is which.
