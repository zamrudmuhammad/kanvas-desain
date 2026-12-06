use serde::{Deserialize, Serialize};

use crate::model::{
    ArtboardSpec, Fill, FlexLayout, Id, Node, NodeProps, Page, PathPoint, Sizing, Stroke, TextSpec,
};

/// Every document mutation. The UI and the agent both submit these.
///
/// A batch is atomic: it either applies completely or changes nothing, and it
/// becomes one undo step. Flex layout is re-solved after every batch.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Command {
    Create {
        parent: Id,
        node: Box<Node>,
    },
    Delete {
        ids: Vec<Id>,
    },
    Move {
        ids: Vec<Id>,
        dx: f32,
        dy: f32,
    },
    Resize {
        id: Id,
        width: f32,
        height: f32,
    },
    SetPosition {
        id: Id,
        x: f32,
        y: f32,
    },
    SetFill {
        ids: Vec<Id>,
        fill: Option<Fill>,
    },
    SetStroke {
        ids: Vec<Id>,
        stroke: Option<Stroke>,
    },
    SetOpacity {
        ids: Vec<Id>,
        opacity: f32,
    },
    Rename {
        id: Id,
        name: String,
    },
    SetText {
        id: Id,
        text: TextSpec,
    },
    SetArtboard {
        id: Id,
        spec: ArtboardSpec,
    },
    Reorder {
        parent: Id,
        from: usize,
        to: usize,
    },
    AddPage {
        page: Page,
    },
    RenamePage {
        id: Id,
        name: String,
    },
    DeletePage {
        id: Id,
    },
    /// Wraps siblings in a new group at the position of the first of them.
    Group {
        ids: Vec<Id>,
        id: Id,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
    },
    /// Replaces a group with its children, keeping their absolute positions.
    Ungroup {
        id: Id,
    },
    SetProps {
        ids: Vec<Id>,
        props: NodeProps,
    },
    /// `index` is into the new parent's children after the node is removed from its old parent.
    Reparent {
        id: Id,
        parent: Id,
        index: usize,
    },
    SetLayout {
        id: Id,
        #[serde(default)]
        layout: Option<FlexLayout>,
    },
    SetSizing {
        ids: Vec<Id>,
        #[serde(default)]
        sizing: Option<Sizing>,
    },
    /// Points are absolute in the parent's coordinate space, handles included.
    /// `closed` is left unchanged when absent.
    SetPoints {
        id: Id,
        points: Vec<PathPoint>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        closed: Option<bool>,
    },
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct Diff {
    pub changes: Vec<Change>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Change {
    pub id: Id,
    pub before: Option<Node>,
    pub after: Option<Node>,
}

impl Diff {
    pub fn is_empty(&self) -> bool {
        self.changes.is_empty()
    }

    pub fn changed_ids(&self) -> impl Iterator<Item = &Id> {
        self.changes.iter().map(|c| &c.id)
    }
}
