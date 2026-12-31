N700S GeoFS Extra Vehicles package — UPDATED
=============================================

Files
-----
- N700S_Nozomi_aircraft.json
- N700S_Hikari_aircraft.json
- N700S_Kodama_aircraft.json
- N700S_ExtraVehicles_AddRows.txt
- Original GLB files are included unchanged for reference.

Resource locations
------------------
- Each JSON root part points to the matching GLB in the Hugging Face repository:
  https://huggingface.co/atmosphereatmosphere/oo/resolve/main/
- The cabin chime points to the MP4 placed in the GitHub model root:
  https://raw.githubusercontent.com/supermanone-boop/model/refs/heads/main/Record_2026-12-31-11-57-55_b783bf344239542886fee7b48fa4b892~3.mp4
- Upload the three updated JSON files to the GitHub model repository root, then add the three rows from N700S_ExtraVehicles_AddRows.txt to AIRCRAFT_LIST.

Added in this update
--------------------
- CHIME control pad, using the existing GeoFS instrument/manipulator mechanism and a sound event triggered by flapsTarget movement. No flaps mesh is attached to that control variable.
- Two interior camera presets located at the measured origins of cars 08 and 09 (z=+12.5 m and z=-12.5 m).
- Part bindings for all 16 existing Car_XX_Interior GLB nodes; they are shown when insideView is active.
- Multiplayer sync includes flapsTarget so the chime control state is shared through the existing loader sync mechanism.

Preserved
---------
- Original GLB files are copied byte-for-byte; no mesh, UV, material, texture, transform, or node hierarchy is modified.
- Existing 16-car curve articulation, 56 door parts, and 128 wheel parts remain intact.

Compatibility note
------------------
The GeoFS aircraft-definition Sound type documents file as an MP3 URL. The requested MP4 URL has been inserted exactly, but MP4 playback through GeoFS sound loading is not guaranteed. If it does not play in the client, the audio track must be supplied as MP3 and only the file URL changed.

Not added
---------
No pantograph animation or head/tail lamp animation was invented because the supplied GLB has no separate named pantograph/lamp nodes for those moving/light parts.
