JetJet GeoFS addParts v6.3.0

GitHub: supermanone-boop/model — main root
Replace these two files in the repository root:
- jetjet_addparts.js
- jetjet_addparts.json

GLB remains in Hugging Face osaka (not uploaded to GitHub):
https://huggingface.co/supermanone-boop/osaka/resolve/main/jetjet.glb

Base aircraft: 5073. v6.3 checks both geofs.aircraft.instance.id and aircraftRecord.id.
If either field is 5073, the matching base record is accepted. If neither is 5073, the loader waits up to 30 seconds for the correct aircraft to become active, then reports both IDs. It does not attach to an unrelated aircraft.

Fixes and audit changes:
- Waits for 5073 rather than failing immediately on a transient/alias ID.
- Includes instance.id, aircraftRecord.id, and definition.id in identity diagnostics.
- Re-checks the active aircraft immediately before addParts.
- Prevents concurrent/double execution.
- Checks old v6.0/v6.1 unprefixed and v6.2 namespaced remnants before building.
- Validates config root, model repo/file, [0,0,270] rotation, part names, types, parent references, animation types/values, axes, and finite ratios.
- Verifies every part object and GLB model object was created before committing.
- Restores ac.parts, aircraft definition parts, and ac.models list on a failed build.
- Keeps base flight physics and cameras unchanged; adds only frame parts with GeoFS animation bindings.

Static audit of supplied GLB and JSON:
- GLB nodes: 721; meshes: 554; animations: 208
- JSON parts: 77; animated parts: 75; animation channels: 77
- Missing node names: 0; duplicate part names: 0; missing parent references: 0
- Model file reference: Hugging Face osaka/jetjet.glb
- Model rotation: [0, 0, 270]

Validation includes Node syntax check, JSON parse, GLB JSON chunk parse, node/part/animation cross-checks, and mocked GeoFS 3.9 addParts tests. Not tested in a live GeoFS session.
