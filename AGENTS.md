# Architecture rules
- Coordinate demand-driven Tracksolid sync through a service-only database lease and per-unit provider-time checkpoints; this prevents concurrent fleet work and duplicate history without indexing the large history table.
- All browser Tracksolid triggers use the shared sync coordinator; this coalesces requests and keeps automatic and manual refresh behavior consistent.