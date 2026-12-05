//! Kanvas Desain document core.
//!
//! No I/O, no UI, no Tauri. Every mutation is a [`command::Command`], applied
//! atomically through [`document::Editor`]. The desktop UI and the agent share
//! this surface, which is what makes agent edits undoable and previewable.

pub mod command;
pub mod document;
mod layout;
pub mod model;
pub mod presets;

pub use command::{Change, Command, Diff};
pub use document::{BatchError, Editor, Error, solid, text_node};
pub use presets::{ARTBOARD_PRESETS, ArtboardPreset, preset};
pub use model::{
    ArtboardMode, ArtboardSpec, ColorSpace, CrossAlign, Document, Fill, FlexLayout, GradientStop,
    Id, ImageMode, ImageSpec, Justify, LayoutDirection, Node, NodeKind, NodeProps, Padding, Page,
    PathPoint, Rect, SizeMode, Sizing, Stroke, StrokeAlign, TextAlign, TextSpec, Unit,
    VerticalAlign,
};
