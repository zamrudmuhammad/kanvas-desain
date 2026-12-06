use kanvas_core::{ArtboardSpec, Command, Document, Editor, Error, Node, NodeKind, Page, TextSpec};

fn rect(id: &str) -> Node {
    Node::new(id, NodeKind::Rectangle)
        .sized(100.0, 50.0)
        .at(10.0, 20.0)
}

fn create(id: &str) -> Command {
    Command::Create {
        parent: "a1".into(),
        node: Box::new(rect(id)),
    }
}

#[test]
fn new_document_has_one_screen_artboard() {
    let doc = Document::new();
    assert_eq!(doc.unit, kanvas_core::Unit::Px);
    assert_eq!(doc.pages.len(), 1);
    assert_eq!(doc.pages[0].children.len(), 1);
    assert_eq!(doc.pages[0].children[0].kind, NodeKind::Artboard);
    assert_eq!(doc.pages[0].children[0].width, 1440.0);
    assert_eq!(doc.pages[0].children[0].height, 900.0);
    let spec = doc.pages[0].children[0].artboard.as_ref().unwrap();
    assert_eq!(spec.mode, kanvas_core::ArtboardMode::Screen);
    assert_eq!(spec.unit, kanvas_core::Unit::Px);
}

#[test]
fn create_and_read_node() {
    let mut editor = Editor::empty();
    editor.execute(&[create("r1")]).unwrap();
    let node = editor.document().node("r1").unwrap();
    assert_eq!(node.width, 100.0);
    assert_eq!(node.height, 50.0);
    assert!(node.enabled);
}

#[test]
fn duplicate_id_is_rejected_and_batch_is_atomic() {
    let mut editor = Editor::empty();
    editor.execute(&[create("r1")]).unwrap();
    let error = editor
        .execute(&[
            Command::Move {
                ids: vec!["r1".into()],
                dx: 5.0,
                dy: 5.0,
            },
            create("r1"),
        ])
        .unwrap_err();
    assert_eq!(error, Error::DuplicateId("r1".into()));
    assert_eq!(editor.document().node("r1").unwrap().x, 10.0);
}

#[test]
fn create_into_a_leaf_is_rejected() {
    let mut editor = Editor::empty();
    editor.execute(&[create("r1")]).unwrap();
    let error = editor
        .execute(&[Command::Create {
            parent: "r1".into(),
            node: Box::new(Node::new("child", NodeKind::Rectangle)),
        }])
        .unwrap_err();
    assert!(matches!(error, Error::NotAContainer(_)));
}

#[test]
fn move_updates_absolute_position_of_each_target() {
    let mut editor = Editor::empty();
    editor
        .execute(&[
            create("r1"),
            Command::Create {
                parent: "a1".into(),
                node: Box::new(rect("r2")),
            },
        ])
        .unwrap();
    let diff = editor
        .execute(&[Command::Move {
            ids: vec!["r1".into(), "r2".into()],
            dx: 15.0,
            dy: -5.0,
        }])
        .unwrap();
    assert_eq!(diff.changes.len(), 2);
    assert_eq!(editor.document().node("r1").unwrap().x, 25.0);
    assert_eq!(editor.document().node("r2").unwrap().y, 15.0);
}

#[test]
fn resize_rejects_negative_size() {
    let mut editor = Editor::empty();
    editor.execute(&[create("r1")]).unwrap();
    let error = editor
        .execute(&[Command::Resize {
            id: "r1".into(),
            width: -1.0,
            height: 10.0,
        }])
        .unwrap_err();
    assert!(matches!(error, Error::Invalid(_)));
    assert_eq!(editor.document().node("r1").unwrap().width, 100.0);
}

#[test]
fn set_text_requires_a_text_node() {
    let mut editor = Editor::empty();
    editor.execute(&[create("r1")]).unwrap();
    let error = editor
        .execute(&[Command::SetText {
            id: "r1".into(),
            text: TextSpec::new("hello"),
        }])
        .unwrap_err();
    assert!(matches!(error, Error::Invalid(_)));
}

#[test]
fn text_content_round_trips() {
    let mut editor = Editor::empty();
    editor
        .execute(&[Command::Create {
            parent: "a1".into(),
            node: Box::new(Node::new("t1", NodeKind::Text).sized(200.0, 24.0)),
        }])
        .unwrap();
    editor
        .execute(&[Command::SetText {
            id: "t1".into(),
            text: TextSpec::new("Judul poster"),
        }])
        .unwrap();
    let text = editor.document().node("t1").unwrap().text.clone().unwrap();
    assert_eq!(text.content, "Judul poster");
    assert_eq!(text.font_size, 16.0);
}

#[test]
fn undo_and_redo_restore_exact_state() {
    let mut editor = Editor::empty();
    editor.execute(&[create("r1")]).unwrap();
    editor
        .execute(&[Command::Move {
            ids: vec!["r1".into()],
            dx: 40.0,
            dy: 0.0,
        }])
        .unwrap();
    assert_eq!(editor.document().node("r1").unwrap().x, 50.0);

    editor.undo();
    assert_eq!(editor.document().node("r1").unwrap().x, 10.0);
    editor.undo();
    assert!(editor.document().node("r1").is_none());

    editor.redo();
    assert_eq!(editor.document().node("r1").unwrap().x, 10.0);
    editor.redo();
    assert_eq!(editor.document().node("r1").unwrap().x, 50.0);
    assert!(!editor.can_redo());
}

#[test]
fn writing_a_new_batch_clears_redo() {
    let mut editor = Editor::empty();
    editor.execute(&[create("r1")]).unwrap();
    editor.undo();
    assert!(editor.can_redo());
    editor.execute(&[create("r2")]).unwrap();
    assert!(!editor.can_redo());
}

#[test]
fn artboard_preset_updates_size_and_spec() {
    let mut editor = Editor::empty();
    editor
        .execute(&[Command::SetArtboard {
            id: "a1".into(),
            spec: ArtboardSpec {
                width_mm: 1080.0,
                height_mm: 1080.0,
                unit: kanvas_core::Unit::Px,
                bleed_mm: 0.0,
                safe_mm: 40.0,
                dpi: 72,
                preset_id: Some("ig-post".into()),
                color_space: kanvas_core::ColorSpace::Srgb,
                mode: kanvas_core::ArtboardMode::Screen,
            },
        }])
        .unwrap();
    let artboard = editor.document().node("a1").unwrap();
    assert_eq!(artboard.width, 1080.0);
    assert_eq!(artboard.artboard.as_ref().unwrap().dpi, 72);
}

#[test]
fn delete_removes_the_whole_subtree() {
    let mut editor = Editor::empty();
    let frame = Node::new("f1", NodeKind::Frame)
        .sized(400.0, 300.0)
        .with_child(rect("r1"));
    editor
        .execute(&[Command::Create {
            parent: "a1".into(),
            node: Box::new(frame),
        }])
        .unwrap();
    editor
        .execute(&[Command::Delete {
            ids: vec!["f1".into()],
        }])
        .unwrap();
    assert!(editor.document().node("f1").is_none());
    assert!(editor.document().node("r1").is_none());
}

#[test]
fn reorder_moves_a_child_within_its_parent() {
    let mut editor = Editor::empty();
    for id in ["r1", "r2", "r3"] {
        editor.execute(&[create(id)]).unwrap();
    }
    editor
        .execute(&[Command::Reorder {
            parent: "a1".into(),
            from: 0,
            to: 2,
        }])
        .unwrap();
    let ids: Vec<_> = editor.document().node("a1").unwrap().children[..]
        .iter()
        .map(|n| n.id.as_str())
        .collect();
    assert_eq!(ids, ["r2", "r3", "r1"]);
}

#[test]
fn last_page_cannot_be_deleted() {
    let mut editor = Editor::empty();
    let error = editor
        .execute(&[Command::DeletePage { id: "p1".into() }])
        .unwrap_err();
    assert!(matches!(error, Error::Invalid(_)));
}

#[test]
fn document_serializes_round_trip() {
    let mut editor = Editor::empty();
    editor.execute(&[create("r1")]).unwrap();
    let json = serde_json::to_string(editor.document()).unwrap();
    let back: Document = serde_json::from_str(&json).unwrap();
    assert_eq!(&back, editor.document());
    assert!(json.contains("\"type\":\"rectangle\""));
}

#[test]
fn add_page_validates_ids_across_document() {
    let mut editor = Editor::empty();
    editor.execute(&[create("r1")]).unwrap();
    let page = Page {
        id: "p2".into(),
        name: "Page 2".into(),
        children: vec![rect("r1")],
    };
    let error = editor.execute(&[Command::AddPage { page }]).unwrap_err();
    assert_eq!(error, Error::DuplicateId("r1".into()));
}

#[test]
fn batch_error_names_the_failing_command() {
    let mut editor = Editor::empty();
    editor.execute(&[create("r1")]).unwrap();
    let failure = editor
        .execute_batch(&[
            Command::Move {
                ids: vec!["r1".into()],
                dx: 1.0,
                dy: 1.0,
            },
            Command::Resize {
                id: "missing".into(),
                width: 10.0,
                height: 10.0,
            },
        ])
        .unwrap_err();
    assert_eq!(failure.index, 1);
    assert_eq!(failure.error, Error::NotFound("missing".into()));
    assert_eq!(editor.document().node("r1").unwrap().x, 10.0);
}

#[test]
fn presets_carry_bleed_and_dpi() {
    let a4 = kanvas_core::ArtboardSpec::from_preset("a4-portrait").unwrap();
    assert_eq!(a4.width_mm, 210.0);
    assert_eq!(a4.unit, kanvas_core::Unit::Mm);
    assert_eq!(a4.bleed_mm, 3.0);
    assert_eq!(a4.dpi, 300);

    let social = kanvas_core::ArtboardSpec::from_preset("ig-post").unwrap();
    assert_eq!(social.width_mm, 1080.0);
    assert_eq!(social.unit, kanvas_core::Unit::Px);
    assert_eq!(social.dpi, 72);
    assert_eq!(social.bleed_mm, 0.0);

    let web = kanvas_core::ArtboardSpec::from_preset("web-1440").unwrap();
    assert_eq!(web.width_mm, 1440.0);
    assert_eq!(web.height_mm, 900.0);
    assert_eq!(web.unit, kanvas_core::Unit::Px);
    assert!(kanvas_core::ArtboardSpec::from_preset("mobile-390").is_some());
    assert!(kanvas_core::ArtboardSpec::from_preset("tablet-834").is_some());

    assert!(kanvas_core::ArtboardSpec::from_preset("nope").is_none());
    assert_eq!(kanvas_core::ARTBOARD_PRESETS.len(), 12);
}

#[test]
fn preset_sets_the_artboard_mode() {
    let print = kanvas_core::ArtboardSpec::from_preset("poster-a2").unwrap();
    assert_eq!(print.mode, kanvas_core::ArtboardMode::Print);
    let screen = kanvas_core::ArtboardSpec::from_preset("ig-story").unwrap();
    assert_eq!(screen.mode, kanvas_core::ArtboardMode::Screen);
}

#[test]
fn artboard_mode_defaults_to_print_when_absent() {
    let spec: kanvas_core::ArtboardSpec =
        serde_json::from_str(r#"{"widthMm": 210, "heightMm": 297}"#).unwrap();
    assert_eq!(spec.mode, kanvas_core::ArtboardMode::Print);
}
