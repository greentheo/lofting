// The plank thickness assumed where none is given: 1/2" plywood.
//
// A new project starts with it set, so the moulds are cut a plank inside the
// lines from the start. A project set to 0 says its lines ARE the mould line;
// the planks are then drawn, and the outfit and frames worked out, for this
// nominal thickness outside them.
export const DEFAULT_PLANK = 0.5;
