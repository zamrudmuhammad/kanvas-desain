//! Flex layout solver. Pure: reads the tree and returns the geometry that must change.
//!
//! Coordinates are relative to the parent's origin; a container's padding sits inside
//! its own box. Hug is measured bottom-up with Fill counted as 0; Fill is resolved
//! top-down from the parent's final size, so the two never depend on each other.
//! Text is not measured here: a text node hugs to its stored size.

use crate::model::{
    CrossAlign, FlexLayout, Id, Justify, LayoutDirection, Node, Page, Rect, SizeMode,
};

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Placement {
    pub id: Id,
    pub rect: Rect,
}

/// Returns, in tree pre-order, every node whose x/y/width/height must change.
pub(crate) fn solve(pages: &[Page]) -> Vec<Placement> {
    let mut out = Vec::new();
    for page in pages {
        for node in &page.children {
            place(node, free_rect(node), &mut out);
        }
    }
    out
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct Size {
    width: f32,
    height: f32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Dim {
    Width,
    Height,
}

impl Dim {
    fn main(layout: &FlexLayout) -> Self {
        match layout.direction {
            LayoutDirection::Horizontal => Dim::Width,
            LayoutDirection::Vertical => Dim::Height,
        }
    }

    fn other(self) -> Self {
        match self {
            Dim::Width => Dim::Height,
            Dim::Height => Dim::Width,
        }
    }

    fn of(self, size: Size) -> f32 {
        match self {
            Dim::Width => size.width,
            Dim::Height => size.height,
        }
    }

    fn mode(self, node: &Node) -> SizeMode {
        let sizing = node.sizing.unwrap_or_default();
        match self {
            Dim::Width => sizing.width,
            Dim::Height => sizing.height,
        }
    }

    /// Start and end padding along this axis.
    fn padding(self, layout: &FlexLayout) -> (f32, f32) {
        let p = layout.padding;
        match self {
            Dim::Width => (p.left, p.right),
            Dim::Height => (p.top, p.bottom),
        }
    }
}

fn is_flowed(node: &Node) -> bool {
    node.enabled && !node.absolute
}

/// Explicit `Fixed` sizing; an absent sizing is not pinned, so cross stretch applies.
fn is_pinned(node: &Node, dim: Dim) -> bool {
    node.sizing.is_some() && dim.mode(node) == SizeMode::Fixed
}

fn gap_total(gap: f32, count: usize) -> f32 {
    if count > 1 {
        gap * (count - 1) as f32
    } else {
        0.0
    }
}

/// Size of a node as its parent measures it. A hugging axis of a container with layout
/// takes the content size; every other axis keeps the stored size, Fill included.
/// Content is computed at most once per call, so nested hugs cost linear time.
fn outer_size(node: &Node) -> Size {
    let stored = Size {
        width: node.width,
        height: node.height,
    };
    match &node.layout {
        Some(layout)
            if Dim::Width.mode(node) == SizeMode::Hug
                || Dim::Height.mode(node) == SizeMode::Hug =>
        {
            let content = content_size(node, layout);
            Size {
                width: if Dim::Width.mode(node) == SizeMode::Hug {
                    content.width
                } else {
                    stored.width
                },
                height: if Dim::Height.mode(node) == SizeMode::Hug {
                    content.height
                } else {
                    stored.height
                },
            }
        }
        _ => stored,
    }
}

/// Size a flowed child contributes to its parent's hug: Fill contributes 0 on its axis.
fn measured(node: &Node) -> Size {
    let size = outer_size(node);
    Size {
        width: if Dim::Width.mode(node) == SizeMode::Fill {
            0.0
        } else {
            size.width
        },
        height: if Dim::Height.mode(node) == SizeMode::Fill {
            0.0
        } else {
            size.height
        },
    }
}

fn content_size(node: &Node, layout: &FlexLayout) -> Size {
    let main = Dim::main(layout);
    let cross = main.other();
    let mut main_sum = 0.0;
    let mut cross_max = 0.0_f32;
    let mut count = 0;
    for child in node.children.iter().filter(|c| is_flowed(c)) {
        count += 1;
        let size = measured(child);
        main_sum += main.of(size);
        cross_max = cross_max.max(cross.of(size));
    }
    let (main_start, main_end) = main.padding(layout);
    let (cross_start, cross_end) = cross.padding(layout);
    let main_len = main_start + main_end + main_sum + gap_total(layout.gap, count);
    let cross_len = cross_start + cross_end + cross_max;
    match main {
        Dim::Width => Size {
            width: main_len,
            height: cross_len,
        },
        Dim::Height => Size {
            width: cross_len,
            height: main_len,
        },
    }
}

/// Rect of a node that its parent does not flow: stored position, outer size.
fn free_rect(node: &Node) -> Rect {
    let size = outer_size(node);
    Rect {
        x: node.x,
        y: node.y,
        width: size.width,
        height: size.height,
    }
}

fn place(node: &Node, rect: Rect, out: &mut Vec<Placement>) {
    if rect != node.absolute_bounds() {
        out.push(Placement {
            id: node.id.clone(),
            rect,
        });
    }
    match &node.layout {
        Some(layout) => place_children(
            node,
            layout,
            Size {
                width: rect.width,
                height: rect.height,
            },
            out,
        ),
        None => {
            for child in &node.children {
                place(child, free_rect(child), out);
            }
        }
    }
}

fn place_children(node: &Node, layout: &FlexLayout, size: Size, out: &mut Vec<Placement>) {
    let main = Dim::main(layout);
    let cross = main.other();
    let flowed: Vec<&Node> = node.children.iter().filter(|c| is_flowed(c)).collect();
    let sizes: Vec<Size> = flowed.iter().map(|child| outer_size(child)).collect();
    let count = flowed.len();
    let gaps = gap_total(layout.gap, count);
    let (main_start, main_end) = main.padding(layout);
    let (cross_start, cross_end) = cross.padding(layout);
    let inner_main = (main.of(size) - main_start - main_end).max(0.0);
    let inner_cross = (cross.of(size) - cross_start - cross_end).max(0.0);

    let mut fixed_sum = 0.0;
    let mut fills = 0usize;
    for (child, child_size) in flowed.iter().zip(&sizes) {
        if main.mode(child) == SizeMode::Fill {
            fills += 1;
        } else {
            fixed_sum += main.of(*child_size);
        }
    }
    let fill_share = if fills == 0 {
        0.0
    } else {
        (inner_main - fixed_sum - gaps).max(0.0) / fills as f32
    };
    let main_sizes: Vec<f32> = flowed
        .iter()
        .zip(&sizes)
        .map(|(child, child_size)| {
            if main.mode(child) == SizeMode::Fill {
                fill_share
            } else {
                main.of(*child_size)
            }
        })
        .collect();

    let used: f32 = main_sizes.iter().sum::<f32>() + gaps;
    let free = inner_main - used;
    // With a single child, space-between falls back to start.
    let (lead, between) = match layout.justify {
        Justify::Start => (0.0, layout.gap),
        Justify::Center => (free / 2.0, layout.gap),
        Justify::End => (free, layout.gap),
        Justify::SpaceBetween if count > 1 => {
            (0.0, layout.gap + free.max(0.0) / (count - 1) as f32)
        }
        Justify::SpaceBetween => (0.0, layout.gap),
    };

    let mut rects = Vec::with_capacity(count);
    let mut cursor = lead;
    for ((child, child_size), &main_size) in flowed.iter().zip(&sizes).zip(&main_sizes) {
        let cross_size = match cross.mode(child) {
            SizeMode::Fill => inner_cross,
            _ if layout.align == CrossAlign::Stretch && !is_pinned(child, cross) => inner_cross,
            _ => cross.of(*child_size),
        };
        let cross_offset = match layout.align {
            CrossAlign::Start | CrossAlign::Stretch => 0.0,
            CrossAlign::Center => (inner_cross - cross_size) / 2.0,
            CrossAlign::End => inner_cross - cross_size,
        };
        let main_pos = main_start + cursor;
        let cross_pos = cross_start + cross_offset;
        rects.push(match main {
            Dim::Width => Rect {
                x: main_pos,
                y: cross_pos,
                width: main_size,
                height: cross_size,
            },
            Dim::Height => Rect {
                x: cross_pos,
                y: main_pos,
                width: cross_size,
                height: main_size,
            },
        });
        cursor += main_size + between;
    }

    let mut next = 0;
    for child in &node.children {
        let rect = if is_flowed(child) {
            next += 1;
            rects[next - 1]
        } else {
            free_rect(child)
        };
        place(child, rect, out);
    }
}
