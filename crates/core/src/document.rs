use crate::command::{Change, Command, Diff};
use crate::layout::{self, Placement};
use crate::model::{
    ArtboardSpec, ColorSpace, Document, Fill, FlexLayout, Id, Node, NodeKind, NodeProps, Page,
    PathPoint, Sizing, TextSpec, Unit,
};

#[derive(Debug, Clone, PartialEq)]
pub struct BatchError {
    pub index: usize,
    pub error: Error,
}

impl std::fmt::Display for BatchError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "command {}: {}", self.index, self.error)
    }
}

#[derive(Debug, Clone, thiserror::Error, PartialEq)]
pub enum Error {
    #[error("node {0} not found")]
    NotFound(Id),
    #[error("duplicate id {0}")]
    DuplicateId(Id),
    #[error("node {0} cannot hold children")]
    NotAContainer(Id),
    #[error("page {0} not found")]
    PageNotFound(Id),
    #[error("invalid command: {0}")]
    Invalid(String),
}

impl Document {
    pub fn new() -> Self {
        let artboard = {
            let mut node = Node::new("a1", NodeKind::Artboard).sized(1440.0, 900.0);
            node.artboard = Some(ArtboardSpec::web_1440());
            node.name = Some("Web 1440".into());
            node
        };
        Self {
            version: 1,
            unit: Unit::Px,
            color_space: ColorSpace::Srgb,
            pages: vec![Page {
                id: "p1".into(),
                name: "Page 1".into(),
                children: vec![artboard],
            }],
            variables: Default::default(),
            themes: Default::default(),
        }
    }

    pub fn page(&self, id: &str) -> Option<&Page> {
        self.pages.iter().find(|p| p.id == id)
    }

    pub fn node(&self, id: &str) -> Option<&Node> {
        self.pages.iter().find_map(|p| find(&p.children, id))
    }

    pub fn node_mut(&mut self, id: &str) -> Option<&mut Node> {
        self.pages
            .iter_mut()
            .find_map(|p| find_mut(&mut p.children, id))
    }

    pub fn page_of(&self, id: &str) -> Option<&Page> {
        self.pages.iter().find(|p| find(&p.children, id).is_some())
    }

    pub fn all_ids(&self) -> Vec<Id> {
        let mut out = Vec::new();
        for page in &self.pages {
            collect_ids(&page.children, &mut out);
        }
        out
    }

    /// Applies a batch atomically and returns what changed.
    pub fn apply(&mut self, commands: &[Command]) -> Result<Diff, Error> {
        self.apply_indexed(commands)
            .map_err(|failure| failure.error)
    }

    /// Applies a batch atomically, naming the command that failed.
    pub fn apply_indexed(&mut self, commands: &[Command]) -> Result<Diff, BatchError> {
        let mut next = self.clone();
        let diff = next
            .apply_in_place(commands)
            .map_err(|(index, error)| BatchError { index, error })?;
        *self = next;
        Ok(diff)
    }

    fn apply_in_place(&mut self, commands: &[Command]) -> Result<Diff, (usize, Error)> {
        let mut diff = Diff::default();
        for (index, command) in commands.iter().enumerate() {
            self.apply_one(command, &mut diff)
                .map_err(|error| (index, error))?;
        }
        let placements = layout::solve(&self.pages);
        diff.changes
            .extend(apply_placements(&mut self.pages, &placements));
        Ok(diff)
    }

    fn apply_one(&mut self, command: &Command, diff: &mut Diff) -> Result<(), Error> {
        match command {
            Command::Create { parent, node } => {
                let node: &Node = node;
                if !self.all_ids().iter().any(|id| id == &node.id) {
                    self.validate_subtree(node)?;
                } else {
                    return Err(Error::DuplicateId(node.id.clone()));
                }
                let parent_node = self
                    .node_mut(parent)
                    .ok_or_else(|| Error::NotFound(parent.clone()))?;
                if !parent_node.kind.accepts_children() {
                    return Err(Error::NotAContainer(parent.clone()));
                }
                parent_node.children.push(node.clone());
                diff.changes.push(Change {
                    id: node.id.clone(),
                    before: None,
                    after: Some(node.clone()),
                });
            }
            Command::Delete { ids } => {
                for id in ids {
                    let removed = self.remove_node(id)?;
                    diff.changes.push(Change {
                        id: id.clone(),
                        before: Some(removed),
                        after: None,
                    });
                }
            }
            Command::Move { ids, dx, dy } => {
                for id in ids {
                    let node = self
                        .node_mut(id)
                        .ok_or_else(|| Error::NotFound(id.clone()))?;
                    let before = node.clone();
                    node.x += dx;
                    node.y += dy;
                    diff.changes.push(Change {
                        id: id.clone(),
                        before: Some(before),
                        after: Some(node.clone()),
                    });
                }
            }
            Command::Resize { id, width, height } => {
                if *width < 0.0 || *height < 0.0 {
                    return Err(Error::Invalid("negative size".into()));
                }
                let node = self
                    .node_mut(id)
                    .ok_or_else(|| Error::NotFound(id.clone()))?;
                let before = node.clone();
                node.width = *width;
                node.height = *height;
                diff.changes.push(Change {
                    id: id.clone(),
                    before: Some(before),
                    after: Some(node.clone()),
                });
            }
            Command::SetPosition { id, x, y } => {
                let node = self
                    .node_mut(id)
                    .ok_or_else(|| Error::NotFound(id.clone()))?;
                let before = node.clone();
                node.x = *x;
                node.y = *y;
                diff.changes.push(Change {
                    id: id.clone(),
                    before: Some(before),
                    after: Some(node.clone()),
                });
            }
            Command::SetFill { ids, fill } => {
                for id in ids {
                    let node = self
                        .node_mut(id)
                        .ok_or_else(|| Error::NotFound(id.clone()))?;
                    let before = node.clone();
                    node.fill = fill.clone();
                    diff.changes.push(Change {
                        id: id.clone(),
                        before: Some(before),
                        after: Some(node.clone()),
                    });
                }
            }
            Command::SetStroke { ids, stroke } => {
                for id in ids {
                    let node = self
                        .node_mut(id)
                        .ok_or_else(|| Error::NotFound(id.clone()))?;
                    let before = node.clone();
                    node.stroke = stroke.clone();
                    diff.changes.push(Change {
                        id: id.clone(),
                        before: Some(before),
                        after: Some(node.clone()),
                    });
                }
            }
            Command::SetOpacity { ids, opacity } => {
                if !(0.0..=1.0).contains(opacity) {
                    return Err(Error::Invalid("opacity outside 0..1".into()));
                }
                for id in ids {
                    let node = self
                        .node_mut(id)
                        .ok_or_else(|| Error::NotFound(id.clone()))?;
                    let before = node.clone();
                    node.opacity = *opacity;
                    diff.changes.push(Change {
                        id: id.clone(),
                        before: Some(before),
                        after: Some(node.clone()),
                    });
                }
            }
            Command::Rename { id, name } => {
                let node = self
                    .node_mut(id)
                    .ok_or_else(|| Error::NotFound(id.clone()))?;
                let before = node.clone();
                node.name = Some(name.clone());
                diff.changes.push(Change {
                    id: id.clone(),
                    before: Some(before),
                    after: Some(node.clone()),
                });
            }
            Command::SetText { id, text } => {
                let node = self
                    .node_mut(id)
                    .ok_or_else(|| Error::NotFound(id.clone()))?;
                let before = node.clone();
                if node.kind != NodeKind::Text {
                    return Err(Error::Invalid("not a text node".into()));
                }
                node.text = Some(text.clone());
                diff.changes.push(Change {
                    id: id.clone(),
                    before: Some(before),
                    after: Some(node.clone()),
                });
            }
            Command::SetArtboard { id, spec } => {
                let node = self
                    .node_mut(id)
                    .ok_or_else(|| Error::NotFound(id.clone()))?;
                let before = node.clone();
                if node.kind != NodeKind::Artboard {
                    return Err(Error::Invalid("not an artboard".into()));
                }
                if spec.width_mm <= 0.0 || spec.height_mm <= 0.0 {
                    return Err(Error::Invalid("artboard size must be positive".into()));
                }
                node.width = spec.width_mm;
                node.height = spec.height_mm;
                node.artboard = Some(spec.clone());
                diff.changes.push(Change {
                    id: id.clone(),
                    before: Some(before),
                    after: Some(node.clone()),
                });
            }
            Command::Reorder { parent, from, to } => {
                let parent_node = self
                    .node_mut(parent)
                    .ok_or_else(|| Error::NotFound(parent.clone()))?;
                let len = parent_node.children.len();
                if *from >= len || *to >= len {
                    return Err(Error::Invalid("reorder index out of range".into()));
                }
                let node = parent_node.children.remove(*from);
                parent_node.children.insert(*to, node);
            }
            Command::AddPage { page } => {
                if self.pages.iter().any(|p| p.id == page.id) {
                    return Err(Error::DuplicateId(page.id.clone()));
                }
                self.validate_subtree_of(&page.children)?;
                self.pages.push(page.clone());
            }
            Command::RenamePage { id, name } => {
                let page = self
                    .pages
                    .iter_mut()
                    .find(|p| &p.id == id)
                    .ok_or_else(|| Error::PageNotFound(id.clone()))?;
                page.name = name.clone();
            }
            Command::DeletePage { id } => {
                if self.pages.len() == 1 {
                    return Err(Error::Invalid("a document keeps one page".into()));
                }
                let before = self.pages.len();
                self.pages.retain(|p| &p.id != id);
                if self.pages.len() == before {
                    return Err(Error::PageNotFound(id.clone()));
                }
            }
            Command::Group { ids, id, name } => {
                self.group(ids, id, name.as_deref(), diff)?;
            }
            Command::Ungroup { id } => self.ungroup(id, diff)?,
            Command::SetProps { ids, props } => self.set_props(ids, props, diff)?,
            Command::Reparent { id, parent, index } => {
                self.reparent(id, parent, *index, diff)?;
            }
            Command::SetLayout { id, layout } => self.set_layout(id, *layout, diff)?,
            Command::SetSizing { ids, sizing } => self.set_sizing(ids, *sizing, diff)?,
            Command::SetPoints { id, points, closed } => {
                self.set_points(id, points, *closed, diff)?;
            }
        }
        Ok(())
    }

    fn group(
        &mut self,
        ids: &[Id],
        id: &Id,
        name: Option<&str>,
        diff: &mut Diff,
    ) -> Result<(), Error> {
        let Some(first) = ids.first() else {
            return Err(Error::Invalid("group needs at least one node".into()));
        };
        check_id(id)?;
        if self.node(id).is_some() {
            return Err(Error::DuplicateId(id.clone()));
        }
        if name == Some("") {
            return Err(Error::Invalid("name must not be empty".into()));
        }
        for (i, member) in ids.iter().enumerate() {
            if ids[..i].contains(member) {
                return Err(Error::Invalid(format!("{member} listed twice")));
            }
            let node = self
                .node(member)
                .ok_or_else(|| Error::NotFound(member.clone()))?;
            if node.kind == NodeKind::Artboard {
                return Err(Error::Invalid("artboards cannot be grouped".into()));
            }
        }

        let siblings = self
            .siblings_mut(first)
            .ok_or_else(|| Error::NotFound(first.clone()))?;
        let mut positions = Vec::with_capacity(ids.len());
        for member in ids {
            let pos = siblings
                .iter()
                .position(|n| &n.id == member)
                .ok_or_else(|| Error::Invalid("nodes must share one parent".into()))?;
            positions.push(pos);
        }
        positions.sort_unstable();
        let at = positions[0];
        let mut children = Vec::with_capacity(positions.len());
        for &pos in positions.iter().rev() {
            children.push(siblings.remove(pos));
        }
        children.reverse();

        let (min_x, min_y, max_x, max_y) = children.iter().fold(
            (
                f32::INFINITY,
                f32::INFINITY,
                f32::NEG_INFINITY,
                f32::NEG_INFINITY,
            ),
            |(x0, y0, x1, y1), n| {
                (
                    x0.min(n.x),
                    y0.min(n.y),
                    x1.max(n.x + n.width),
                    y1.max(n.y + n.height),
                )
            },
        );

        let mut child_changes = Vec::new();
        for child in &mut children {
            let before = child.clone();
            child.x -= min_x;
            child.y -= min_y;
            if *child != before {
                child_changes.push(Change {
                    id: child.id.clone(),
                    before: Some(before),
                    after: Some(child.clone()),
                });
            }
        }

        let mut group = Node::new(id.clone(), NodeKind::Group)
            .at(min_x, min_y)
            .sized(max_x - min_x, max_y - min_y);
        group.name = name.map(str::to_owned);
        group.children = children;
        diff.changes.push(Change {
            id: id.clone(),
            before: None,
            after: Some(group.clone()),
        });
        diff.changes.extend(child_changes);
        siblings.insert(at, group);
        Ok(())
    }

    fn ungroup(&mut self, id: &Id, diff: &mut Diff) -> Result<(), Error> {
        let kind = self
            .node(id)
            .ok_or_else(|| Error::NotFound(id.clone()))?
            .kind;
        if kind != NodeKind::Group {
            return Err(Error::Invalid(format!("{id} is not a group")));
        }
        let siblings = self
            .siblings_mut(id)
            .ok_or_else(|| Error::NotFound(id.clone()))?;
        let at = siblings
            .iter()
            .position(|n| &n.id == id)
            .ok_or_else(|| Error::NotFound(id.clone()))?;
        let group = siblings.remove(at);

        let moved: Vec<Node> = group
            .children
            .iter()
            .map(|child| {
                let mut moved = child.clone();
                moved.x += group.x;
                moved.y += group.y;
                moved
            })
            .collect();
        let child_changes: Vec<Change> = group
            .children
            .iter()
            .zip(&moved)
            .map(|(before, after)| Change {
                id: after.id.clone(),
                before: Some(before.clone()),
                after: Some(after.clone()),
            })
            .collect();

        diff.changes.push(Change {
            id: id.clone(),
            before: Some(group),
            after: None,
        });
        diff.changes.extend(child_changes);
        for (offset, child) in moved.into_iter().enumerate() {
            siblings.insert(at + offset, child);
        }
        Ok(())
    }

    fn set_props(&mut self, ids: &[Id], props: &NodeProps, diff: &mut Diff) -> Result<(), Error> {
        check_props(props)?;
        for id in ids {
            let node = self
                .node_mut(id)
                .ok_or_else(|| Error::NotFound(id.clone()))?;
            let before = node.clone();
            apply_props(node, props)?;
            if *node != before {
                diff.changes.push(Change {
                    id: id.clone(),
                    before: Some(before),
                    after: Some(node.clone()),
                });
            }
        }
        Ok(())
    }

    fn reparent(
        &mut self,
        id: &Id,
        parent: &Id,
        index: usize,
        diff: &mut Diff,
    ) -> Result<(), Error> {
        let node = self.node(id).ok_or_else(|| Error::NotFound(id.clone()))?;
        if node.kind == NodeKind::Artboard {
            return Err(Error::Invalid("artboards cannot be reparented".into()));
        }
        if id == parent || find(&node.children, parent).is_some() {
            return Err(Error::Invalid(format!("{id} cannot move into itself")));
        }
        let target = self
            .node(parent)
            .ok_or_else(|| Error::NotFound(parent.clone()))?;
        if !target.kind.accepts_children() {
            return Err(Error::NotAContainer(parent.clone()));
        }
        let (ax, ay) = self
            .absolute_xy(id)
            .ok_or_else(|| Error::NotFound(id.clone()))?;
        let (px, py) = self
            .absolute_xy(parent)
            .ok_or_else(|| Error::NotFound(parent.clone()))?;

        let before = self.remove_node(id)?;
        let mut moved = before.clone();
        moved.x = ax - px;
        moved.y = ay - py;
        let target = self
            .node_mut(parent)
            .ok_or_else(|| Error::NotFound(parent.clone()))?;
        if index > target.children.len() {
            return Err(Error::Invalid("reparent index out of range".into()));
        }
        diff.changes.push(Change {
            id: id.clone(),
            before: Some(before),
            after: Some(moved.clone()),
        });
        target.children.insert(index, moved);
        Ok(())
    }

    fn set_layout(
        &mut self,
        id: &Id,
        layout: Option<FlexLayout>,
        diff: &mut Diff,
    ) -> Result<(), Error> {
        let node = self
            .node_mut(id)
            .ok_or_else(|| Error::NotFound(id.clone()))?;
        if !node.kind.is_container() {
            return Err(Error::Invalid(format!("{id} cannot take a layout")));
        }
        if let Some(layout) = &layout {
            check_layout(layout)?;
        }
        let before = node.clone();
        node.layout = layout;
        diff.changes.push(Change {
            id: id.clone(),
            before: Some(before),
            after: Some(node.clone()),
        });
        Ok(())
    }

    fn set_sizing(
        &mut self,
        ids: &[Id],
        sizing: Option<Sizing>,
        diff: &mut Diff,
    ) -> Result<(), Error> {
        for id in ids {
            let node = self
                .node_mut(id)
                .ok_or_else(|| Error::NotFound(id.clone()))?;
            let before = node.clone();
            node.sizing = sizing;
            diff.changes.push(Change {
                id: id.clone(),
                before: Some(before),
                after: Some(node.clone()),
            });
        }
        Ok(())
    }

    fn set_points(
        &mut self,
        id: &Id,
        points: &[PathPoint],
        closed: Option<bool>,
        diff: &mut Diff,
    ) -> Result<(), Error> {
        if points.len() < 2 {
            return Err(Error::Invalid("a path needs at least two points".into()));
        }
        let node = self
            .node_mut(id)
            .ok_or_else(|| Error::NotFound(id.clone()))?;
        if node.kind != NodeKind::Path {
            return Err(Error::Invalid(format!("{id} is not a path")));
        }
        let before = node.clone();
        let (lo, hi) = points_bounds(points);
        node.x = lo[0];
        node.y = lo[1];
        node.width = hi[0] - lo[0];
        node.height = hi[1] - lo[1];
        let to_local = |[x, y]: [f32; 2]| [x - lo[0], y - lo[1]];
        node.points = points
            .iter()
            .map(|p| PathPoint {
                x: p.x - lo[0],
                y: p.y - lo[1],
                r#in: p.r#in.map(to_local),
                out: p.out.map(to_local),
            })
            .collect();
        if let Some(closed) = closed {
            node.closed = closed;
        }
        diff.changes.push(Change {
            id: id.clone(),
            before: Some(before),
            after: Some(node.clone()),
        });
        Ok(())
    }

    fn validate_subtree(&self, node: &Node) -> Result<(), Error> {
        let ids = self.all_ids();
        let mut seen = Vec::new();
        validate_node(node, &ids, &mut seen)
    }

    fn validate_subtree_of(&self, nodes: &[Node]) -> Result<(), Error> {
        let ids = self.all_ids();
        let mut seen = Vec::new();
        for node in nodes {
            validate_node(node, &ids, &mut seen)?;
        }
        Ok(())
    }

    fn remove_node(&mut self, id: &str) -> Result<Node, Error> {
        for page in &mut self.pages {
            if let Some(node) = remove(&mut page.children, id) {
                return Ok(node);
            }
        }
        Err(Error::NotFound(id.into()))
    }

    /// Child list that directly holds `id`, for sibling edits.
    fn siblings_mut(&mut self, id: &str) -> Option<&mut Vec<Node>> {
        self.pages
            .iter_mut()
            .find_map(|page| siblings_in_mut(&mut page.children, id))
    }

    /// Absolute position of a node: the sum of x/y along its ancestor chain.
    fn absolute_xy(&self, id: &str) -> Option<(f32, f32)> {
        self.pages
            .iter()
            .find_map(|page| absolute_in(&page.children, id, 0.0, 0.0))
    }
}

impl Default for Document {
    fn default() -> Self {
        Self::new()
    }
}

fn find<'a>(nodes: &'a [Node], id: &str) -> Option<&'a Node> {
    for node in nodes {
        if node.id == id {
            return Some(node);
        }
        if let Some(hit) = find(&node.children, id) {
            return Some(hit);
        }
    }
    None
}

fn find_mut<'a>(nodes: &'a mut [Node], id: &str) -> Option<&'a mut Node> {
    for node in nodes {
        if node.id == id {
            return Some(node);
        }
        if let Some(hit) = find_mut(&mut node.children, id) {
            return Some(hit);
        }
    }
    None
}

fn remove(nodes: &mut Vec<Node>, id: &str) -> Option<Node> {
    if let Some(index) = nodes.iter().position(|n| n.id == id) {
        return Some(nodes.remove(index));
    }
    for node in nodes {
        if let Some(hit) = remove(&mut node.children, id) {
            return Some(hit);
        }
    }
    None
}

fn siblings_in_mut<'a>(nodes: &'a mut Vec<Node>, id: &str) -> Option<&'a mut Vec<Node>> {
    if nodes.iter().any(|n| n.id == id) {
        return Some(nodes);
    }
    nodes
        .iter_mut()
        .find_map(|node| siblings_in_mut(&mut node.children, id))
}

fn absolute_in(nodes: &[Node], id: &str, ox: f32, oy: f32) -> Option<(f32, f32)> {
    nodes.iter().find_map(|node| {
        let (x, y) = (ox + node.x, oy + node.y);
        if node.id == id {
            Some((x, y))
        } else {
            absolute_in(&node.children, id, x, y)
        }
    })
}

fn collect_ids(nodes: &[Node], out: &mut Vec<Id>) {
    for node in nodes {
        out.push(node.id.clone());
        collect_ids(&node.children, out);
    }
}

fn check_id(id: &str) -> Result<(), Error> {
    if id.is_empty() || id.contains('/') {
        return Err(Error::Invalid(format!("bad id {id:?}")));
    }
    Ok(())
}

fn non_negative(value: f32, name: &str) -> Result<(), Error> {
    if value >= 0.0 {
        Ok(())
    } else {
        Err(Error::Invalid(format!("{name} must be >= 0")))
    }
}

fn check_layout(layout: &FlexLayout) -> Result<(), Error> {
    non_negative(layout.gap, "gap")?;
    let padding = layout.padding;
    non_negative(padding.top, "padding")?;
    non_negative(padding.right, "padding")?;
    non_negative(padding.bottom, "padding")?;
    non_negative(padding.left, "padding")
}

fn check_props(props: &NodeProps) -> Result<(), Error> {
    if props.name.as_deref() == Some("") {
        return Err(Error::Invalid("name must not be empty".into()));
    }
    if let Some(width) = props.width {
        non_negative(width, "width")?;
    }
    if let Some(height) = props.height {
        non_negative(height, "height")?;
    }
    if let Some(radius) = props.radius {
        non_negative(radius, "radius")?;
    }
    if let Some(opacity) = props.opacity
        && !(0.0..=1.0).contains(&opacity)
    {
        return Err(Error::Invalid("opacity outside 0..1".into()));
    }
    Ok(())
}

fn apply_props(node: &mut Node, props: &NodeProps) -> Result<(), Error> {
    if let Some(name) = &props.name {
        node.name = Some(name.clone());
    }
    if let Some(x) = props.x {
        node.x = x;
    }
    if let Some(y) = props.y {
        node.y = y;
    }
    if let Some(width) = props.width {
        node.width = width;
    }
    if let Some(height) = props.height {
        node.height = height;
    }
    if let Some(rotation) = props.rotation {
        node.rotation = rotation;
    }
    if let Some(opacity) = props.opacity {
        node.opacity = opacity;
    }
    if let Some(radius) = props.radius {
        node.radius = radius;
    }
    if let Some(enabled) = props.enabled {
        node.enabled = enabled;
    }
    if let Some(locked) = props.locked {
        node.locked = locked;
    }
    if let Some(absolute) = props.absolute {
        node.absolute = absolute;
    }
    if let Some(closed) = props.closed {
        node.closed = closed;
    }

    // An artboard's spec mirrors its frame size, as SetArtboard writes it. Units and
    // presets are left to SetArtboard.
    if node.kind == NodeKind::Artboard && (props.width.is_some() || props.height.is_some()) {
        if !(node.width > 0.0 && node.height > 0.0) {
            return Err(Error::Invalid("artboard size must be positive".into()));
        }
        if let Some(spec) = node.artboard.as_mut() {
            spec.width_mm = node.width;
            spec.height_mm = node.height;
        }
    }
    if node.closed && node.kind != NodeKind::Path {
        return Err(Error::Invalid("closed applies to paths only".into()));
    }
    Ok(())
}

/// Bounding box over vertices and their handles, as `[min, max]` corners.
fn points_bounds(points: &[PathPoint]) -> ([f32; 2], [f32; 2]) {
    points
        .iter()
        .flat_map(|p| [Some([p.x, p.y]), p.r#in, p.out])
        .flatten()
        .fold(
            ([f32::INFINITY; 2], [f32::NEG_INFINITY; 2]),
            |(lo, hi), [x, y]| ([lo[0].min(x), lo[1].min(y)], [hi[0].max(x), hi[1].max(y)]),
        )
}

/// Writes solver output into the tree and returns one change per placed node, with
/// `before` and `after` snapshots. Placements are in pre-order, matching the tree walk.
fn apply_placements(pages: &mut [Page], placements: &[Placement]) -> Vec<Change> {
    if placements.is_empty() {
        return Vec::new();
    }
    let mut befores = Vec::with_capacity(placements.len());
    let mut next = 0;
    for_each_node_mut(pages, &mut |node| {
        if let Some(placement) = placements.get(next)
            && placement.id == node.id
        {
            befores.push(node.clone());
            node.x = placement.rect.x;
            node.y = placement.rect.y;
            node.width = placement.rect.width;
            node.height = placement.rect.height;
            next += 1;
        }
    });

    // A second walk, so a container's `after` includes its children's new positions.
    let mut afters = Vec::with_capacity(placements.len());
    let mut next = 0;
    for_each_node_mut(pages, &mut |node| {
        if placements.get(next).is_some_and(|p| p.id == node.id) {
            afters.push(node.clone());
            next += 1;
        }
    });

    placements
        .iter()
        .zip(befores)
        .zip(afters)
        .map(|((placement, before), after)| Change {
            id: placement.id.clone(),
            before: Some(before),
            after: Some(after),
        })
        .collect()
}

fn for_each_node_mut(pages: &mut [Page], visit: &mut dyn FnMut(&mut Node)) {
    for page in pages {
        visit_subtree(&mut page.children, visit);
    }
}

fn visit_subtree(nodes: &mut [Node], visit: &mut dyn FnMut(&mut Node)) {
    for node in nodes {
        visit(node);
        visit_subtree(&mut node.children, visit);
    }
}

fn validate_node(node: &Node, existing: &[Id], seen: &mut Vec<Id>) -> Result<(), Error> {
    check_id(&node.id)?;
    if existing.iter().any(|id| id == &node.id) || seen.contains(&node.id) {
        return Err(Error::DuplicateId(node.id.clone()));
    }
    if node.width < 0.0 || node.height < 0.0 {
        return Err(Error::Invalid("negative size".into()));
    }
    non_negative(node.radius, "radius")?;
    if let Some(layout) = &node.layout {
        if !node.kind.is_container() {
            return Err(Error::Invalid(format!("{} cannot take a layout", node.id)));
        }
        check_layout(layout)?;
    }
    if node.closed && node.kind != NodeKind::Path {
        return Err(Error::Invalid("closed applies to paths only".into()));
    }
    if node.kind == NodeKind::Path && node.points.len() < 2 {
        return Err(Error::Invalid("a path needs at least two points".into()));
    }
    if !node.children.is_empty() && !node.kind.accepts_children() {
        return Err(Error::NotAContainer(node.id.clone()));
    }
    seen.push(node.id.clone());
    for child in &node.children {
        validate_node(child, existing, seen)?;
    }
    Ok(())
}

/// Editor state: document plus undo history. One batch, one undo step.
#[derive(Debug, Clone)]
pub struct Editor {
    doc: Document,
    undo: Vec<Document>,
    redo: Vec<Document>,
    max_history: usize,
}

impl Editor {
    pub fn new(doc: Document) -> Self {
        Self {
            doc,
            undo: Vec::new(),
            redo: Vec::new(),
            max_history: 100,
        }
    }

    pub fn empty() -> Self {
        Self::new(Document::new())
    }

    pub fn document(&self) -> &Document {
        &self.doc
    }

    pub fn document_mut(&mut self) -> &mut Document {
        &mut self.doc
    }

    pub fn execute(&mut self, commands: &[Command]) -> Result<Diff, Error> {
        self.execute_batch(commands)
            .map_err(|failure| failure.error)
    }

    pub fn execute_batch(&mut self, commands: &[Command]) -> Result<Diff, BatchError> {
        let before = self.doc.clone();
        let diff = self.doc.apply_indexed(commands)?;
        if !diff.is_empty() {
            self.undo.push(before);
            if self.undo.len() > self.max_history {
                self.undo.remove(0);
            }
            self.redo.clear();
        }
        Ok(diff)
    }

    pub fn undo(&mut self) -> Option<&Document> {
        let previous = self.undo.pop()?;
        self.redo.push(std::mem::replace(&mut self.doc, previous));
        Some(&self.doc)
    }

    pub fn redo(&mut self) -> Option<&Document> {
        let next = self.redo.pop()?;
        self.undo.push(std::mem::replace(&mut self.doc, next));
        Some(&self.doc)
    }

    pub fn can_undo(&self) -> bool {
        !self.undo.is_empty()
    }

    pub fn can_redo(&self) -> bool {
        !self.redo.is_empty()
    }

    pub fn replace(&mut self, doc: Document) {
        self.doc = doc;
        self.undo.clear();
        self.redo.clear();
    }
}

/// Re-exported so a caller can build fills without reaching into model.
pub fn solid(color: impl Into<String>) -> Fill {
    Fill::Solid {
        color: color.into(),
    }
}

pub fn text_node(id: impl Into<Id>, content: impl Into<String>, width: f32) -> Node {
    let mut node = Node::new(id, NodeKind::Text).sized(width, 20.0);
    node.text = Some(TextSpec::new(content));
    node
}
