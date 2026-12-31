N700S GeoFS Extra Vehicles package — CHIME FIXED
=================================================

Files
-----
- N700S_Nozomi_aircraft.json
- N700S_Hikari_aircraft.json
- N700S_Kodama_aircraft.json
- N700S_ExtraVehicles_AddRows.txt
- Original GLB files are included unchanged.

Resource locations
------------------
- The three train GLBs remain at the existing Hugging Face repository:
  https://huggingface.co/atmosphereatmosphere/oo/resolve/main/
- The cabin-chime MP4 URL in all three JSON definitions is:
  https://huggingface.co/atmosphereatmosphere/oo/resolve/main/Record_2026-12-31-11-57-55_b783bf344239542886fee7b48fa4b892~3.mp4
- Upload the three JSON files to the GitHub model repository root, then add the
  three rows from N700S_ExtraVehicles_AddRows.txt to AIRCRAFT_LIST.

Built-in chime definition
-------------------------
- Uses the GeoFS aircraft-definition `soundSet` and `sounds` structure from
  the supplied MetroLiner definition.
- CHIME control pad uses the existing `instruments` / `manipulator` mechanism.
- The CHIME pad uses `setAccessories`; the one-shot sound event is triggered
  while `accessoriesPosition` moves through 0.01–0.99.
- `accessoriesPosition` is included in `multiplayerSync.values`.
- No custom playback UI or loader-side playback code is added.

Compatibility note
------------------
- The MP4 URL is retained exactly as requested.
- The supplied MetroLiner definition uses MP3 sound files. The GeoFS native
  sound loader may not decode MP4 files even though the `file` URL is present.
  MP4 playback therefore needs testing in GeoFS. If the native sound loader
  rejects it, an MP3 audio file would be required for this same definition.

Preserved
---------
- Original GLB files are copied byte-for-byte.
- Existing 16-car model and articulated part definitions are not modified,
  except for the requested cabin-chime definition, its control binding, and
  multiplayer state value.
