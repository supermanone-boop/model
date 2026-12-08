JetJet GeoFS addParts v6.4.0

GitHub repository: supermanone-boop/model (main branch, repository root)
Upload/replace only:
- jetjet_addparts.js
- jetjet_addparts.json

Model binary stays in Hugging Face osaka:
https://huggingface.co/supermanone-boop/osaka/resolve/main/jetjet.glb

Base aircraft: 5073. Current instance/record/definition IDs are checked.

Important v6.4 fixes:
- Removed the incorrect assumption that native addParts must replace the parts-map object. GeoFS builds may replace the map or mutate/reuse the existing map. Both behaviors are supported.
- Snapshots the original base parts map before addParts and restores/merges it after native part creation.
- Verifies actual JetJet part objects rather than relying on map identity. A no-op or incomplete addParts now reports the missing parts and runtime map mode.
- Detaches the temporary construction root's mount before attaching it to the original live aircraft root.
- Rollback restores the original parts map, aircraft definition parts, and model registry.
- Saves plain serializable part definitions before addParts mutates definitions with runtime objects.
- Replaces unsupported animation field preoffset with GeoFS native offset.
- Keeps rotation [0, 0, 270] and Hugging Face model base.
- Camera, FOV, flight physics, engine and mass settings are not modified.

Static source/data checks and mocked tests are included in jetjet_addparts_report.json. A live GeoFS device test is not claimed.
