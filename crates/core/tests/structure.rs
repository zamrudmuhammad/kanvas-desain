use kanvas_core::{
    Command, CrossAlign, Document, Editor, Error, FlexLayout, Justify, LayoutDirection, Node,
    NodeKind, NodeProps, Padding, PathPoint, SizeMode, Sizing,
};

fn boxed(id: &str, x: f32, y: f32, width: f32, height: f32) -> Node {
    Node::new(id, NodeKind::Rectangle)
        .at(x, y)
        .sized(width, height)
}

fn create(parent: &str, node: Node) -> Command {
    Command::Create {
        parent: parent.into(),
        node: Box::new(node),
    }
}

fn group(ids: &[&str], id: &str, name: Option<&str>) -> Command {
    Command::Group {
        ids: ids.iter().map(|s| s.to_string()).collect(),
        id: id.into(),
        name: name.map(str::to_owned),
    }
}

fn scene() -> Editor {
    let mut editor = Editor::empty();
    editor
        .execute(&[
            create("a1", boxed("r1", 10.0, 20.0, 100.0, 50.0)),
            create("a1", boxed("r2", 200.0, 10.0, 50.0, 80.0)),
            create("a1", boxed("r3", 300.0, 300.0, 20.0, 20.0)),
        ])
        .unwrap();
    editor
}

fn child_ids(editor: &Editor, parent: &str) -> Vec<String> {
    editor
        .document()
        .node(parent)
        .unwrap()
        .children
        .iter()
        .map(|n| n.id.clone())
        .collect()
}

fn geometry(editor: &Editor, id: &str) -> (f32, f32, f32, f32) {
    let node = editor.document().node(id).unwrap();
    (node.x, node.y, node.width, node.height)
}

#[test]
fn group_keeps_sibling_order_and_wraps_children_bounds() {
    let mut editor = scene();
    editor
        .execute(&[group(&["r3", "r1"], "g1", Some("Grup"))])
        .unwrap();

    assert_eq!(child_ids(&editor, "a1"), ["g1", "r2"]);
    let node = editor.document().node("g1").unwrap();
    assert_eq!(node.kind, NodeKind::Group);
    assert_eq!(node.name.as_deref(), Some("Grup"));
    assert_eq!(
        (node.x, node.y, node.width, node.height),
        (10.0, 20.0, 310.0, 300.0)
    );
    assert_eq!(child_ids(&editor, "g1"), ["r1", "r3"]);
    assert_eq!(geometry(&editor, "r1"), (0.0, 0.0, 100.0, 50.0));
    assert_eq!(geometry(&editor, "r3"), (290.0, 280.0, 20.0, 20.0));
}

#[test]
fn group_diff_lists_the_group_then_only_children_that_moved() {
    let mut editor = Editor::empty();
    editor
        .execute(&[
            create("a1", boxed("r1", 10.0, 20.0, 100.0, 50.0)),
            create("a1", boxed("r2", 10.0, 40.0, 50.0, 80.0)),
        ])
        .unwrap();
    let diff = editor.execute(&[group(&["r1", "r2"], "g1", None)]).unwrap();

    let changed: Vec<String> = diff.changed_ids().cloned().collect();
    assert_eq!(changed, ["g1", "r1", "r2"]);
    assert!(diff.changes[0].before.is_none());
    assert_eq!(diff.changes[2].before.as_ref().unwrap().y, 40.0);
    assert_eq!(diff.changes[2].after.as_ref().unwrap().y, 20.0);
}

#[test]
fn group_at_the_origin_leaves_children_out_of_the_diff() {
    let mut editor = Editor::empty();
    editor
        .execute(&[
            create("a1", boxed("r1", 0.0, 0.0, 100.0, 50.0)),
            create("a1", boxed("r2", 10.0, 40.0, 50.0, 80.0)),
        ])
        .unwrap();
    let diff = editor.execute(&[group(&["r1", "r2"], "g1", None)]).unwrap();

    let changed: Vec<String> = diff.changed_ids().cloned().collect();
    assert_eq!(changed, ["g1"]);
}

#[test]
fn group_rejects_invalid_selections_without_changing_the_document() {
    let mut editor = scene();
    let frame = Node::new("f1", NodeKind::Frame)
        .at(0.0, 0.0)
        .sized(400.0, 400.0)
        .with_child(boxed("r4", 5.0, 5.0, 10.0, 10.0));
    editor.execute(&[create("a1", frame)]).unwrap();
    let before = editor.document().clone();

    assert!(matches!(
        editor.execute(&[group(&[], "g1", None)]),
        Err(Error::Invalid(_))
    ));
    assert!(matches!(
        editor.execute(&[group(&["r1", "r4"], "g1", None)]),
        Err(Error::Invalid(_))
    ));
    assert!(matches!(
        editor.execute(&[group(&["a1"], "g1", None)]),
        Err(Error::Invalid(_))
    ));
    assert!(matches!(
        editor.execute(&[group(&["r1", "missing"], "g1", None)]),
        Err(Error::NotFound(_))
    ));
    assert!(matches!(
        editor.execute(&[group(&["r1", "r1"], "g1", None)]),
        Err(Error::Invalid(_))
    ));
    assert_eq!(
        editor.execute(&[group(&["r1"], "r2", None)]),
        Err(Error::DuplicateId("r2".into()))
    );
    assert_eq!(editor.document(), &before);
}

#[test]
fn group_undo_restores_the_exact_previous_document() {
    let mut editor = scene();
    let before = editor.document().clone();
    editor.execute(&[group(&["r1", "r2"], "g1", None)]).unwrap();

    editor.undo();
    assert_eq!(editor.document(), &before);
    editor.redo();
    assert_eq!(child_ids(&editor, "a1"), ["g1", "r3"]);
}

#[test]
fn ungroup_restores_absolute_positions_at_the_group_index() {
    let mut editor = scene();
    editor.execute(&[group(&["r2", "r3"], "g1", None)]).unwrap();
    assert_eq!(child_ids(&editor, "a1"), ["r1", "g1"]);

    editor
        .execute(&[Command::Ungroup { id: "g1".into() }])
        .unwrap();
    assert_eq!(child_ids(&editor, "a1"), ["r1", "r2", "r3"]);
    assert_eq!(geometry(&editor, "r2"), (200.0, 10.0, 50.0, 80.0));
    assert_eq!(geometry(&editor, "r3"), (300.0, 300.0, 20.0, 20.0));
}

#[test]
fn ungroup_rejects_a_node_that_is_not_a_group() {
    let mut editor = scene();
    let error = editor
        .execute(&[Command::Ungroup { id: "r1".into() }])
        .unwrap_err();
    assert!(matches!(error, Error::Invalid(_)));
}

#[test]
fn ungroup_removes_an_empty_group() {
    let mut editor = scene();
    editor
        .execute(&[create(
            "a1",
            Node::new("g0", NodeKind::Group)
                .at(0.0, 0.0)
                .sized(10.0, 10.0),
        )])
        .unwrap();
    editor
        .execute(&[Command::Ungroup { id: "g0".into() }])
        .unwrap();
    assert!(editor.document().node("g0").is_none());
}

#[test]
fn ungroup_undo_restores_the_grouped_state() {
    let mut editor = scene();
    editor.execute(&[group(&["r1", "r2"], "g1", None)]).unwrap();
    let grouped = editor.document().clone();
    editor
        .execute(&[Command::Ungroup { id: "g1".into() }])
        .unwrap();

    editor.undo();
    assert_eq!(editor.document(), &grouped);
}

#[test]
fn set_props_applies_present_fields_to_every_id() {
    let mut editor = scene();
    let props = NodeProps {
        x: Some(10.0),
        width: Some(200.0),
        locked: Some(true),
        enabled: Some(false),
        ..Default::default()
    };
    editor
        .execute(&[Command::SetProps {
            ids: vec!["r1".into(), "r2".into()],
            props,
        }])
        .unwrap();

    let r1 = editor.document().node("r1").unwrap();
    assert_eq!((r1.x, r1.y, r1.width), (10.0, 20.0, 200.0));
    assert!(r1.locked && !r1.enabled);
    let r2 = editor.document().node("r2").unwrap();
    assert_eq!((r2.x, r2.width), (10.0, 200.0));
}

#[test]
fn set_props_rejects_negative_width_and_keeps_the_batch_atomic() {
    let mut editor = scene();
    let error = editor
        .execute(&[
            Command::SetProps {
                ids: vec!["r1".into()],
                props: NodeProps {
                    x: Some(99.0),
                    ..Default::default()
                },
            },
            Command::SetProps {
                ids: vec!["r2".into()],
                props: NodeProps {
                    width: Some(-1.0),
                    ..Default::default()
                },
            },
        ])
        .unwrap_err();
    assert!(matches!(error, Error::Invalid(_)));
    assert_eq!(editor.document().node("r1").unwrap().x, 10.0);
}

#[test]
fn set_props_rejects_opacity_outside_the_unit_range() {
    let mut editor = scene();
    let too_high = NodeProps {
        opacity: Some(1.5),
        ..Default::default()
    };
    let error = editor
        .execute(&[Command::SetProps {
            ids: vec!["r1".into()],
            props: too_high,
        }])
        .unwrap_err();
    assert!(matches!(error, Error::Invalid(_)));

    editor
        .execute(&[Command::SetProps {
            ids: vec!["r1".into()],
            props: NodeProps {
                opacity: Some(0.5),
                ..Default::default()
            },
        }])
        .unwrap();
    assert_eq!(editor.document().node("r1").unwrap().opacity, 0.5);
}

#[test]
fn set_props_rejects_invalid_names_radius_and_closed_on_non_paths() {
    let mut editor = scene();
    for props in [
        NodeProps {
            name: Some(String::new()),
            ..Default::default()
        },
        NodeProps {
            radius: Some(-1.0),
            ..Default::default()
        },
        NodeProps {
            closed: Some(true),
            ..Default::default()
        },
    ] {
        let error = editor
            .execute(&[Command::SetProps {
                ids: vec!["r1".into()],
                props,
            }])
            .unwrap_err();
        assert!(matches!(error, Error::Invalid(_)));
    }
}

#[test]
fn set_props_with_empty_props_is_a_no_op() {
    let mut editor = scene();
    let before = editor.document().clone();
    let diff = editor
        .execute(&[Command::SetProps {
            ids: vec!["r1".into()],
            props: NodeProps::default(),
        }])
        .unwrap();
    assert!(diff.is_empty());
    assert_eq!(editor.document(), &before);
}

#[test]
fn artboard_size_props_keep_the_spec_in_step() {
    let mut editor = Editor::empty();
    editor
        .execute(&[Command::SetProps {
            ids: vec!["a1".into()],
            props: NodeProps {
                width: Some(1200.0),
                ..Default::default()
            },
        }])
        .unwrap();
    let artboard = editor.document().node("a1").unwrap();
    assert_eq!(artboard.width, 1200.0);
    assert_eq!(artboard.artboard.as_ref().unwrap().width_mm, 1200.0);

    let error = editor
        .execute(&[Command::SetProps {
            ids: vec!["a1".into()],
            props: NodeProps {
                height: Some(0.0),
                ..Default::default()
            },
        }])
        .unwrap_err();
    assert!(matches!(error, Error::Invalid(_)));
}

/// a1 > [f1 > [r1, g], f2, leaf]; g is a frame inside f1.
fn nested() -> Editor {
    let mut editor = Editor::empty();
    let f1 = Node::new("f1", NodeKind::Frame)
        .at(100.0, 100.0)
        .sized(400.0, 400.0)
        .with_child(boxed("r1", 10.0, 10.0, 100.0, 50.0))
        .with_child(
            Node::new("g", NodeKind::Frame)
                .at(5.0, 5.0)
                .sized(50.0, 50.0),
        );
    let f2 = Node::new("f2", NodeKind::Frame)
        .at(50.0, 60.0)
        .sized(300.0, 300.0);
    editor
        .execute(&[
            create("a1", f1),
            create("a1", f2),
            create("a1", boxed("leaf", 0.0, 0.0, 10.0, 10.0)),
        ])
        .unwrap();
    editor
}

#[test]
fn reparent_keeps_the_absolute_position() {
    let mut editor = nested();
    editor
        .execute(&[Command::Reparent {
            id: "r1".into(),
            parent: "f2".into(),
            index: 0,
        }])
        .unwrap();
    // r1 sat at (110, 110) in artboard space; f2 has its origin at (50, 60).
    assert_eq!(geometry(&editor, "r1"), (60.0, 50.0, 100.0, 50.0));
    assert_eq!(child_ids(&editor, "f2"), ["r1"]);
    assert_eq!(child_ids(&editor, "f1"), ["g"]);

    editor
        .execute(&[Command::Reparent {
            id: "r1".into(),
            parent: "a1".into(),
            index: 0,
        }])
        .unwrap();
    assert_eq!(geometry(&editor, "r1"), (110.0, 110.0, 100.0, 50.0));
}

#[test]
fn reparent_rejects_moving_a_node_into_itself_or_a_descendant() {
    let mut editor = nested();
    let before = editor.document().clone();
    for parent in ["f1", "g"] {
        let error = editor
            .execute(&[Command::Reparent {
                id: "f1".into(),
                parent: parent.into(),
                index: 0,
            }])
            .unwrap_err();
        assert!(matches!(error, Error::Invalid(_)));
    }
    assert_eq!(editor.document(), &before);
}

#[test]
fn reparent_rejects_artboards_leaves_and_missing_nodes() {
    let mut editor = nested();
    let artboard = editor
        .execute(&[Command::Reparent {
            id: "a1".into(),
            parent: "f1".into(),
            index: 0,
        }])
        .unwrap_err();
    assert!(matches!(artboard, Error::Invalid(_)));

    let leaf_parent = editor
        .execute(&[Command::Reparent {
            id: "f2".into(),
            parent: "leaf".into(),
            index: 0,
        }])
        .unwrap_err();
    assert_eq!(leaf_parent, Error::NotAContainer("leaf".into()));

    let missing = editor
        .execute(&[Command::Reparent {
            id: "nope".into(),
            parent: "f2".into(),
            index: 0,
        }])
        .unwrap_err();
    assert_eq!(missing, Error::NotFound("nope".into()));
}

#[test]
fn reparent_index_counts_after_the_node_is_removed() {
    let mut editor = nested();
    // a1 = [f1, f2, leaf]; moving f1 leaves two siblings, so index 2 is the end.
    let too_far = editor
        .execute(&[Command::Reparent {
            id: "f1".into(),
            parent: "a1".into(),
            index: 3,
        }])
        .unwrap_err();
    assert!(matches!(too_far, Error::Invalid(_)));

    editor
        .execute(&[Command::Reparent {
            id: "f1".into(),
            parent: "a1".into(),
            index: 2,
        }])
        .unwrap();
    assert_eq!(child_ids(&editor, "a1"), ["f2", "leaf", "f1"]);
}

#[test]
fn reparent_undo_restores_the_exact_previous_document() {
    let mut editor = nested();
    let before = editor.document().clone();
    editor
        .execute(&[Command::Reparent {
            id: "r1".into(),
            parent: "f2".into(),
            index: 0,
        }])
        .unwrap();
    editor.undo();
    assert_eq!(editor.document(), &before);
}

fn vertex(x: f32, y: f32) -> PathPoint {
    PathPoint {
        x,
        y,
        r#in: None,
        out: None,
    }
}

fn path_editor() -> Editor {
    let mut editor = Editor::empty();
    let mut path = Node::new("p1", NodeKind::Path);
    path.points = vec![vertex(0.0, 0.0), vertex(10.0, 0.0)];
    editor.execute(&[create("a1", path)]).unwrap();
    editor
}

fn set_points(id: &str, points: Vec<PathPoint>, closed: Option<bool>) -> Command {
    Command::SetPoints {
        id: id.into(),
        points,
        closed,
    }
}

#[test]
fn set_points_normalises_to_the_bounds_and_localises_the_points() {
    let mut editor = path_editor();
    let points = vec![
        PathPoint {
            x: 100.0,
            y: 100.0,
            r#in: None,
            out: Some([120.0, 100.0]),
        },
        PathPoint {
            x: 200.0,
            y: 150.0,
            r#in: Some([180.0, 150.0]),
            out: None,
        },
    ];
    editor.execute(&[set_points("p1", points, None)]).unwrap();

    let path = editor.document().node("p1").unwrap();
    assert_eq!(
        (path.x, path.y, path.width, path.height),
        (100.0, 100.0, 100.0, 50.0)
    );
    assert_eq!(
        path.points,
        [
            PathPoint {
                x: 0.0,
                y: 0.0,
                r#in: None,
                out: Some([20.0, 0.0]),
            },
            PathPoint {
                x: 100.0,
                y: 50.0,
                r#in: Some([80.0, 50.0]),
                out: None,
            },
        ]
    );
}

#[test]
fn set_points_bounds_include_handles() {
    let mut editor = path_editor();
    let points = vec![
        PathPoint {
            x: 0.0,
            y: 0.0,
            r#in: None,
            out: Some([-30.0, 10.0]),
        },
        vertex(50.0, 0.0),
    ];
    editor.execute(&[set_points("p1", points, None)]).unwrap();

    let path = editor.document().node("p1").unwrap();
    assert_eq!(
        (path.x, path.y, path.width, path.height),
        (-30.0, 0.0, 80.0, 10.0)
    );
    assert_eq!(path.points[0].x, 30.0);
    assert_eq!(path.points[0].out, Some([0.0, 10.0]));
    assert_eq!(path.points[1].x, 80.0);
}

#[test]
fn set_points_rejects_non_paths_and_fewer_than_two_points() {
    let mut editor = scene();
    let error = editor
        .execute(&[set_points(
            "r1",
            vec![vertex(0.0, 0.0), vertex(1.0, 1.0)],
            None,
        )])
        .unwrap_err();
    assert!(matches!(error, Error::Invalid(_)));

    let mut editor = path_editor();
    let error = editor
        .execute(&[set_points("p1", vec![vertex(0.0, 0.0)], None)])
        .unwrap_err();
    assert!(matches!(error, Error::Invalid(_)));
    assert_eq!(editor.document().node("p1").unwrap().points.len(), 2);

    let mut lone = Node::new("p2", NodeKind::Path);
    lone.points = vec![vertex(0.0, 0.0)];
    let error = editor.execute(&[create("a1", lone)]).unwrap_err();
    assert!(matches!(error, Error::Invalid(_)));
}

#[test]
fn set_points_keeps_closed_when_omitted() {
    let mut editor = path_editor();
    let two = || vec![vertex(0.0, 0.0), vertex(10.0, 10.0)];

    editor
        .execute(&[set_points("p1", two(), Some(true))])
        .unwrap();
    assert!(editor.document().node("p1").unwrap().closed);

    editor.execute(&[set_points("p1", two(), None)]).unwrap();
    assert!(editor.document().node("p1").unwrap().closed);

    editor
        .execute(&[set_points("p1", two(), Some(false))])
        .unwrap();
    assert!(!editor.document().node("p1").unwrap().closed);
}

#[test]
fn set_points_undo_restores_the_previous_path() {
    let mut editor = path_editor();
    let before = editor.document().clone();
    editor
        .execute(&[set_points(
            "p1",
            vec![vertex(5.0, 5.0), vertex(9.0, 9.0)],
            Some(true),
        )])
        .unwrap();
    editor.undo();
    assert_eq!(editor.document(), &before);
}

#[test]
fn new_commands_use_the_contract_op_names_and_round_trip() {
    let padding = Padding {
        top: 1.0,
        right: 2.0,
        bottom: 3.0,
        left: 4.0,
    };
    let layout = FlexLayout {
        direction: LayoutDirection::Vertical,
        gap: 8.0,
        padding,
        justify: Justify::SpaceBetween,
        align: CrossAlign::Stretch,
    };
    let commands = [
        (group(&["a", "b"], "g", Some("Grup")), "group"),
        (Command::Ungroup { id: "g".into() }, "ungroup"),
        (
            Command::SetProps {
                ids: vec!["a".into()],
                props: NodeProps {
                    x: Some(1.0),
                    locked: Some(true),
                    ..Default::default()
                },
            },
            "set_props",
        ),
        (
            Command::Reparent {
                id: "a".into(),
                parent: "f".into(),
                index: 2,
            },
            "reparent",
        ),
        (
            Command::SetLayout {
                id: "f".into(),
                layout: Some(layout),
            },
            "set_layout",
        ),
        (
            Command::SetSizing {
                ids: vec!["a".into()],
                sizing: Some(Sizing {
                    width: SizeMode::Fill,
                    height: SizeMode::Hug,
                }),
            },
            "set_sizing",
        ),
        (
            set_points("p", vec![vertex(0.0, 0.0), vertex(1.0, 1.0)], Some(true)),
            "set_points",
        ),
    ];

    for (command, op) in &commands {
        let value = serde_json::to_value(command).unwrap();
        assert_eq!(value["op"], *op);
        let json = serde_json::to_string(command).unwrap();
        let back: Command = serde_json::from_str(&json).unwrap();
        assert_eq!(&back, command, "{json}");
    }

    let layout_json = serde_json::to_value(Command::SetLayout {
        id: "f".into(),
        layout: Some(layout),
    })
    .unwrap();
    assert_eq!(layout_json["layout"]["direction"], "vertical");
    assert_eq!(layout_json["layout"]["justify"], "space_between");
    assert_eq!(layout_json["layout"]["align"], "stretch");
}

#[test]
fn set_props_parses_only_the_fields_it_is_given() {
    let command: Command =
        serde_json::from_str(r#"{"op":"set_props","ids":["a"],"props":{"x":10,"width":200}}"#)
            .unwrap();
    let Command::SetProps { ids, props } = command else {
        panic!("expected set_props");
    };
    assert_eq!(ids, ["a"]);
    assert_eq!(
        props,
        NodeProps {
            x: Some(10.0),
            width: Some(200.0),
            ..Default::default()
        }
    );
    assert!(serde_json::from_str::<NodeProps>(r#"{"bogus":1}"#).is_err());
}

#[test]
fn node_without_new_fields_serializes_exactly_as_before() {
    let node = Node::new("r1", NodeKind::Rectangle)
        .at(1.0, 2.0)
        .sized(3.0, 4.0);
    let value = serde_json::to_value(&node).unwrap();
    let mut keys: Vec<&str> = value
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    keys.sort();
    assert_eq!(
        keys,
        [
            "enabled", "height", "id", "opacity", "rotation", "type", "width", "x", "y"
        ]
    );

    let old: Node =
        serde_json::from_str(r#"{"id":"r1","type":"rectangle","x":1,"y":2,"width":3,"height":4}"#)
            .unwrap();
    assert_eq!(old, node);
}

#[test]
fn document_with_new_fields_round_trips() {
    let mut editor = scene();
    editor.execute(&[group(&["r1", "r2"], "g1", None)]).unwrap();
    let json = serde_json::to_string(editor.document()).unwrap();
    let back: Document = serde_json::from_str(&json).unwrap();
    assert_eq!(&back, editor.document());
}
