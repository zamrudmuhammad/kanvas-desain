use kanvas_core::{
    Command, CrossAlign, Editor, Error, FlexLayout, Justify, LayoutDirection, Node, NodeKind,
    Padding, SizeMode, Sizing,
};

fn boxed(id: &str, width: f32, height: f32) -> Node {
    Node::new(id, NodeKind::Rectangle).sized(width, height)
}

fn sized_by(mut node: Node, width: SizeMode, height: SizeMode) -> Node {
    node.sizing = Some(Sizing { width, height });
    node
}

fn pad(value: f32) -> Padding {
    Padding {
        top: value,
        right: value,
        bottom: value,
        left: value,
    }
}

fn flex(direction: LayoutDirection) -> FlexLayout {
    FlexLayout {
        direction,
        ..Default::default()
    }
}

/// Artboard a1 holding frame f1 (at 0,0) with the given children.
fn frame_with(children: Vec<Node>, width: f32, height: f32) -> Editor {
    let mut editor = Editor::empty();
    let mut frame = Node::new("f1", NodeKind::Frame).sized(width, height);
    frame.children = children;
    editor
        .execute(&[Command::Create {
            parent: "a1".into(),
            node: Box::new(frame),
        }])
        .unwrap();
    editor
}

fn set_layout(editor: &mut Editor, id: &str, layout: FlexLayout) {
    editor
        .execute(&[Command::SetLayout {
            id: id.into(),
            layout: Some(layout),
        }])
        .unwrap();
}

fn rect_of(editor: &Editor, id: &str) -> (f32, f32, f32, f32) {
    let node = editor.document().node(id).unwrap();
    (node.x, node.y, node.width, node.height)
}

#[test]
fn row_gap_and_padding_place_children_in_order() {
    let mut editor = frame_with(
        vec![
            boxed("A", 100.0, 50.0),
            boxed("B", 100.0, 50.0),
            boxed("C", 100.0, 50.0),
        ],
        400.0,
        200.0,
    );
    set_layout(
        &mut editor,
        "f1",
        FlexLayout {
            gap: 10.0,
            padding: pad(20.0),
            ..flex(LayoutDirection::Horizontal)
        },
    );
    assert_eq!(rect_of(&editor, "A"), (20.0, 20.0, 100.0, 50.0));
    assert_eq!(rect_of(&editor, "B"), (130.0, 20.0, 100.0, 50.0));
    assert_eq!(rect_of(&editor, "C"), (240.0, 20.0, 100.0, 50.0));
}

#[test]
fn column_stacks_children_with_gap() {
    let mut editor = frame_with(
        vec![
            boxed("A", 100.0, 50.0),
            boxed("B", 100.0, 50.0),
            boxed("C", 100.0, 50.0),
        ],
        400.0,
        400.0,
    );
    set_layout(
        &mut editor,
        "f1",
        FlexLayout {
            gap: 8.0,
            ..flex(LayoutDirection::Vertical)
        },
    );
    assert_eq!(rect_of(&editor, "A"), (0.0, 0.0, 100.0, 50.0));
    assert_eq!(rect_of(&editor, "B"), (0.0, 58.0, 100.0, 50.0));
    assert_eq!(rect_of(&editor, "C"), (0.0, 116.0, 100.0, 50.0));
}

fn three_boxes() -> Vec<Node> {
    vec![
        boxed("A", 100.0, 50.0),
        boxed("B", 100.0, 50.0),
        boxed("C", 100.0, 50.0),
    ]
}

#[test]
fn justify_center_splits_the_free_space() {
    let mut editor = frame_with(three_boxes(), 400.0, 200.0);
    set_layout(
        &mut editor,
        "f1",
        FlexLayout {
            justify: Justify::Center,
            ..flex(LayoutDirection::Horizontal)
        },
    );
    assert_eq!(rect_of(&editor, "A").0, 50.0);
    assert_eq!(rect_of(&editor, "B").0, 150.0);
    assert_eq!(rect_of(&editor, "C").0, 250.0);
}

#[test]
fn justify_end_pushes_children_to_the_far_edge() {
    let mut editor = frame_with(three_boxes(), 400.0, 200.0);
    set_layout(
        &mut editor,
        "f1",
        FlexLayout {
            justify: Justify::End,
            ..flex(LayoutDirection::Horizontal)
        },
    );
    assert_eq!(rect_of(&editor, "A").0, 100.0);
    assert_eq!(rect_of(&editor, "C").0, 300.0);
}

#[test]
fn justify_space_between_spreads_children_edge_to_edge() {
    let mut editor = frame_with(three_boxes(), 400.0, 200.0);
    set_layout(
        &mut editor,
        "f1",
        FlexLayout {
            justify: Justify::SpaceBetween,
            ..flex(LayoutDirection::Horizontal)
        },
    );
    assert_eq!(rect_of(&editor, "A").0, 0.0);
    assert_eq!(rect_of(&editor, "B").0, 150.0);
    assert_eq!(rect_of(&editor, "C").0, 300.0);
}

#[test]
fn space_between_with_one_child_acts_as_start() {
    let mut editor = frame_with(vec![boxed("A", 100.0, 50.0)], 400.0, 200.0);
    set_layout(
        &mut editor,
        "f1",
        FlexLayout {
            padding: pad(20.0),
            justify: Justify::SpaceBetween,
            ..flex(LayoutDirection::Horizontal)
        },
    );
    assert_eq!(rect_of(&editor, "A").0, 20.0);
}

#[test]
fn align_center_centers_on_the_cross_axis() {
    let mut editor = frame_with(vec![boxed("A", 100.0, 50.0)], 400.0, 200.0);
    set_layout(
        &mut editor,
        "f1",
        FlexLayout {
            align: CrossAlign::Center,
            ..flex(LayoutDirection::Horizontal)
        },
    );
    assert_eq!(rect_of(&editor, "A"), (0.0, 75.0, 100.0, 50.0));
}

#[test]
fn align_stretch_fills_children_unless_their_cross_size_is_fixed() {
    let pinned = sized_by(boxed("P", 100.0, 50.0), SizeMode::Fixed, SizeMode::Fixed);
    let mut editor = frame_with(vec![boxed("S", 100.0, 50.0), pinned], 400.0, 200.0);
    set_layout(
        &mut editor,
        "f1",
        FlexLayout {
            padding: Padding {
                top: 10.0,
                bottom: 10.0,
                ..Default::default()
            },
            align: CrossAlign::Stretch,
            ..flex(LayoutDirection::Horizontal)
        },
    );
    assert_eq!(rect_of(&editor, "S"), (0.0, 10.0, 100.0, 180.0));
    assert_eq!(rect_of(&editor, "P"), (100.0, 10.0, 100.0, 50.0));
}

#[test]
fn hugging_container_takes_its_content_size() {
    let mut editor = frame_with(
        vec![boxed("A", 100.0, 50.0), boxed("B", 100.0, 50.0)],
        400.0,
        200.0,
    );
    set_layout(
        &mut editor,
        "f1",
        FlexLayout {
            gap: 10.0,
            padding: pad(5.0),
            ..flex(LayoutDirection::Horizontal)
        },
    );
    editor
        .execute(&[Command::SetSizing {
            ids: vec!["f1".into()],
            sizing: Some(Sizing {
                width: SizeMode::Hug,
                height: SizeMode::Fixed,
            }),
        }])
        .unwrap();
    // 5 + 100 + 10 + 100 + 5 wide; the fixed height is kept.
    assert_eq!(rect_of(&editor, "f1"), (0.0, 0.0, 220.0, 200.0));
    assert_eq!(rect_of(&editor, "B").0, 115.0);
}

#[test]
fn hugging_child_inside_a_flex_parent_uses_its_own_content() {
    let mut hug = Node::new("h", NodeKind::Frame).sized(10.0, 10.0);
    hug.children = vec![boxed("a", 50.0, 20.0), boxed("b", 50.0, 20.0)];
    let mut parent = Node::new("p", NodeKind::Frame).sized(400.0, 200.0);
    parent.children = vec![hug, boxed("k", 30.0, 10.0)];
    let mut editor = Editor::empty();
    editor
        .execute(&[Command::Create {
            parent: "a1".into(),
            node: Box::new(parent),
        }])
        .unwrap();
    editor
        .execute(&[
            Command::SetLayout {
                id: "p".into(),
                layout: Some(flex(LayoutDirection::Horizontal)),
            },
            Command::SetLayout {
                id: "h".into(),
                layout: Some(FlexLayout {
                    gap: 4.0,
                    ..flex(LayoutDirection::Vertical)
                }),
            },
            Command::SetSizing {
                ids: vec!["h".into()],
                sizing: Some(Sizing {
                    width: SizeMode::Hug,
                    height: SizeMode::Hug,
                }),
            },
        ])
        .unwrap();
    assert_eq!(rect_of(&editor, "h"), (0.0, 0.0, 50.0, 44.0));
    assert_eq!(rect_of(&editor, "k").0, 50.0);
}

#[test]
fn fill_children_split_the_space_left_after_fixed_children() {
    let fill = || sized_by(boxed("x", 0.0, 50.0), SizeMode::Fill, SizeMode::Fixed);
    let mut b = fill();
    b.id = "B".into();
    let mut c = fill();
    c.id = "C".into();
    let mut editor = frame_with(vec![boxed("A", 100.0, 50.0), b, c], 400.0, 200.0);
    set_layout(
        &mut editor,
        "f1",
        FlexLayout {
            gap: 10.0,
            ..flex(LayoutDirection::Horizontal)
        },
    );
    // 400 - 100 - 2 * 10 = 280 left, split 140 / 140.
    assert_eq!(rect_of(&editor, "B"), (110.0, 0.0, 140.0, 50.0));
    assert_eq!(rect_of(&editor, "C"), (260.0, 0.0, 140.0, 50.0));
}

#[test]
fn fill_child_inside_a_hug_parent_resolves_to_zero_on_the_hug_axis() {
    let fill_child = sized_by(boxed("F", 100.0, 50.0), SizeMode::Fill, SizeMode::Fixed);
    let mut outer = Node::new("H", NodeKind::Frame).sized(300.0, 100.0);
    outer.children = vec![fill_child];
    let mut editor = Editor::empty();
    editor
        .execute(&[Command::Create {
            parent: "a1".into(),
            node: Box::new(outer),
        }])
        .unwrap();
    editor
        .execute(&[
            Command::SetLayout {
                id: "H".into(),
                layout: Some(flex(LayoutDirection::Horizontal)),
            },
            Command::SetSizing {
                ids: vec!["H".into()],
                sizing: Some(Sizing {
                    width: SizeMode::Hug,
                    height: SizeMode::Fixed,
                }),
            },
        ])
        .unwrap();
    assert_eq!(rect_of(&editor, "H").2, 0.0);
    assert_eq!(rect_of(&editor, "F").2, 0.0);
}

#[test]
fn absolute_child_opts_out_of_the_flow() {
    let mut absolute = boxed("abs", 100.0, 50.0);
    absolute.absolute = true;
    absolute.x = 300.0;
    absolute.y = 150.0;
    let mut editor = frame_with(
        vec![boxed("A", 100.0, 50.0), absolute, boxed("C", 100.0, 50.0)],
        400.0,
        200.0,
    );
    set_layout(
        &mut editor,
        "f1",
        FlexLayout {
            gap: 10.0,
            ..flex(LayoutDirection::Horizontal)
        },
    );
    assert_eq!(rect_of(&editor, "A").0, 0.0);
    assert_eq!(rect_of(&editor, "C").0, 110.0);
    assert_eq!(rect_of(&editor, "abs"), (300.0, 150.0, 100.0, 50.0));
}

#[test]
fn hidden_child_is_excluded_from_the_flow_and_left_as_stored() {
    let mut hidden = boxed("H", 100.0, 50.0);
    hidden.enabled = false;
    hidden.x = 40.0;
    hidden.y = 40.0;
    let mut editor = frame_with(
        vec![boxed("A", 100.0, 50.0), hidden, boxed("C", 100.0, 50.0)],
        400.0,
        200.0,
    );
    set_layout(
        &mut editor,
        "f1",
        FlexLayout {
            gap: 10.0,
            ..flex(LayoutDirection::Horizontal)
        },
    );
    assert_eq!(rect_of(&editor, "C").0, 110.0);
    assert_eq!(rect_of(&editor, "H"), (40.0, 40.0, 100.0, 50.0));
}

#[test]
fn clearing_the_layout_keeps_the_solved_geometry() {
    let mut editor = frame_with(
        vec![boxed("A", 100.0, 50.0), boxed("B", 100.0, 50.0)],
        400.0,
        200.0,
    );
    set_layout(
        &mut editor,
        "f1",
        FlexLayout {
            gap: 10.0,
            padding: pad(20.0),
            ..flex(LayoutDirection::Horizontal)
        },
    );
    let diff = editor
        .execute(&[Command::SetLayout {
            id: "f1".into(),
            layout: None,
        }])
        .unwrap();

    assert_eq!(diff.changes.len(), 1);
    assert_eq!(editor.document().node("f1").unwrap().layout, None);
    assert_eq!(rect_of(&editor, "A"), (20.0, 20.0, 100.0, 50.0));
    assert_eq!(rect_of(&editor, "B"), (130.0, 20.0, 100.0, 50.0));
    assert_eq!(rect_of(&editor, "f1"), (0.0, 0.0, 400.0, 200.0));
}

#[test]
fn set_layout_rejects_non_containers_and_negative_values() {
    let mut editor = frame_with(vec![boxed("A", 100.0, 50.0)], 400.0, 200.0);
    let leaf = editor
        .execute(&[Command::SetLayout {
            id: "A".into(),
            layout: Some(flex(LayoutDirection::Horizontal)),
        }])
        .unwrap_err();
    assert!(matches!(leaf, Error::Invalid(_)));

    for layout in [
        FlexLayout {
            gap: -1.0,
            ..Default::default()
        },
        FlexLayout {
            padding: Padding {
                left: -1.0,
                ..Default::default()
            },
            ..Default::default()
        },
    ] {
        let error = editor
            .execute(&[Command::SetLayout {
                id: "f1".into(),
                layout: Some(layout),
            }])
            .unwrap_err();
        assert!(matches!(error, Error::Invalid(_)));
    }
    assert_eq!(editor.document().node("f1").unwrap().layout, None);
}

#[test]
fn set_layout_undo_restores_the_exact_previous_document() {
    let mut editor = frame_with(
        vec![boxed("A", 100.0, 50.0), boxed("B", 100.0, 50.0)],
        400.0,
        200.0,
    );
    let before = editor.document().clone();
    set_layout(
        &mut editor,
        "f1",
        FlexLayout {
            gap: 10.0,
            ..flex(LayoutDirection::Horizontal)
        },
    );
    editor.undo();
    assert_eq!(editor.document(), &before);
}

#[test]
fn diff_lists_the_container_and_only_the_children_that_moved() {
    let mut editor = frame_with(
        vec![boxed("A", 100.0, 50.0), {
            let mut b = boxed("B", 100.0, 50.0);
            b.x = 300.0;
            b
        }],
        400.0,
        200.0,
    );
    let diff = editor
        .execute(&[Command::SetLayout {
            id: "f1".into(),
            layout: Some(flex(LayoutDirection::Horizontal)),
        }])
        .unwrap();
    let changed: Vec<String> = diff.changed_ids().cloned().collect();
    assert_eq!(changed, ["f1", "B"]);
    assert_eq!(rect_of(&editor, "B").0, 100.0);
}

#[test]
fn child_created_into_a_flex_container_is_placed_by_the_solver() {
    let mut editor = frame_with(vec![], 400.0, 200.0);
    set_layout(
        &mut editor,
        "f1",
        FlexLayout {
            gap: 10.0,
            ..flex(LayoutDirection::Horizontal)
        },
    );
    editor
        .execute(&[
            Command::Create {
                parent: "f1".into(),
                node: Box::new(boxed("A", 100.0, 50.0)),
            },
            Command::Create {
                parent: "f1".into(),
                node: Box::new(boxed("B", 100.0, 50.0)),
            },
        ])
        .unwrap();
    assert_eq!(rect_of(&editor, "A").0, 0.0);
    assert_eq!(rect_of(&editor, "B").0, 110.0);
}

#[test]
fn set_layout_null_clears_the_layout() {
    let command: Command =
        serde_json::from_str(r#"{"op":"set_layout","id":"f1","layout":null}"#).unwrap();
    assert_eq!(
        command,
        Command::SetLayout {
            id: "f1".into(),
            layout: None
        }
    );
}

#[test]
fn deeply_nested_hug_containers_solve_without_blowing_up() {
    // Each of the 40 hugging frames adds 1 of padding per side around its child.
    let mut inner = boxed("leaf", 10.0, 10.0);
    for depth in (0..40).rev() {
        let mut frame = Node::new(format!("f{depth}"), NodeKind::Frame).sized(0.0, 0.0);
        frame.children = vec![inner];
        frame.layout = Some(FlexLayout {
            padding: pad(1.0),
            ..flex(LayoutDirection::Horizontal)
        });
        frame.sizing = Some(Sizing {
            width: SizeMode::Hug,
            height: SizeMode::Hug,
        });
        inner = frame;
    }
    let mut editor = Editor::empty();
    editor
        .execute(&[Command::Create {
            parent: "a1".into(),
            node: Box::new(inner),
        }])
        .unwrap();
    assert_eq!(rect_of(&editor, "f0"), (0.0, 0.0, 90.0, 90.0));
}
