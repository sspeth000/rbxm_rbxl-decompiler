use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use rbx_dom_weak::{types::{Ref, Variant}, ustr, WeakDom};
use serde::Serialize;
use std::io::Cursor;
use wasm_bindgen::prelude::*;

const MAX_INPUT_BYTES: usize = 512 * 1024 * 1024;

#[derive(Serialize)]
struct OutputFile {
    path: String,
    content: String,
    encoding: &'static str,
}

#[derive(Serialize)]
struct ExportResult {
    input_name: String,
    instance_count: usize,
    script_count: usize,
    files: Vec<OutputFile>,
    warnings: Vec<String>,
}

fn safe_segment(input: &str) -> String {
    let mut value = input.chars().map(|ch| {
        if ch.is_control() || matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
            '_'
        } else {
            ch
        }
    }).collect::<String>().trim().trim_matches('.').to_string();

    if value.is_empty() || value == "." || value == ".." {
        value = "Unnamed".into();
    }

    // Truncate on a UTF-8 character boundary.
    if value.len() > 100 {
        let mut end = 100;
        while !value.is_char_boundary(end) {
            end -= 1;
        }
        value.truncate(end);
    }
    value
}

fn unique_child_name(base: &str, used: &mut std::collections::HashMap<String, usize>) -> String {
    let count = used.entry(base.to_lowercase()).or_insert(0);
    *count += 1;
    if *count == 1 {
        base.to_string()
    } else {
        format!("{base} ({})", *count)
    }
}

fn xml_for_refs(dom: &WeakDom, refs: &[Ref]) -> Result<Vec<u8>, String> {
    let mut output = Vec::new();
    rbx_xml::to_writer_default(&mut output, dom, refs)
        .map_err(|error| format!("XML serialization failed: {error}"))?;
    Ok(output)
}

fn add_base64_file(files: &mut Vec<OutputFile>, path: String, bytes: Vec<u8>) {
    files.push(OutputFile {
        path,
        content: BASE64.encode(bytes),
        encoding: "base64",
    });
}

fn script_extension(class_name: &str) -> Option<&'static str> {
    match class_name {
        "Script" => Some("server.lua"),
        "LocalScript" => Some("client.lua"),
        "ModuleScript" => Some("module.lua"),
        _ => None,
    }
}

fn walk_instances(
    dom: &WeakDom,
    refs: &[Ref],
    hierarchy_path: &str,
    files: &mut Vec<OutputFile>,
    instance_count: &mut usize,
    script_count: &mut usize,
    warnings: &mut Vec<String>,
) -> Result<(), String> {
    let mut used_names = std::collections::HashMap::new();

    for referent in refs {
        let instance = dom.get_by_ref(*referent)
            .ok_or_else(|| "Invalid instance reference in parsed hierarchy.".to_string())?;

        *instance_count += 1;

        // Include the class in folder names so same-named, different-class
        // instances remain easy to distinguish in a file manager.
        let label = safe_segment(&format!("{} [{}]", instance.name, instance.class.as_str()));
        let segment = unique_child_name(&label, &mut used_names);
        let instance_path = if hierarchy_path.is_empty() {
            segment
        } else {
            format!("{hierarchy_path}/{segment}")
        };

        // One companion per instance, nested to mirror the Explorer hierarchy.
        add_base64_file(
            files,
            format!("Instances/{instance_path}.rbxmx"),
            xml_for_refs(dom, &[*referent])?,
        );

        if let Some(extension) = script_extension(instance.class.as_str()) {
            match instance.properties.get(&ustr("Source")) {
                Some(Variant::String(source)) => {
                    files.push(OutputFile {
                        path: format!("Scripts/{instance_path}.{extension}"),
                        content: source.clone(),
                        encoding: "utf-8",
                    });
                    *script_count += 1;
                }
                Some(other) => warnings.push(format!(
                    "{} ({}) Source is {:?}; preserved in its XML companion, not emitted as text.",
                    instance_path, instance.class, other.ty()
                )),
                None => warnings.push(format!(
                    "{} ({}) has no readable Source string; instance data was preserved.",
                    instance_path, instance.class
                )),
            }
        }

        walk_instances(
            dom,
            instance.children(),
            &instance_path,
            files,
            instance_count,
            script_count,
            warnings,
        )?;
    }

    Ok(())
}

#[wasm_bindgen]
pub fn decompile_file(bytes: &[u8], filename: &str) -> Result<JsValue, JsValue> {
    if bytes.is_empty() {
        return Err(JsValue::from_str("The selected file is empty."));
    }
    if bytes.len() > MAX_INPUT_BYTES {
        return Err(JsValue::from_str("File exceeds the current 512 MB browser-processing limit."));
    }

    let lower = filename.to_ascii_lowercase();
    if !(lower.ends_with(".rbxm") || lower.ends_with(".rbxl")) {
        return Err(JsValue::from_str("Choose a .rbxm or .rbxl file."));
    }

    let dom = rbx_binary::from_reader(Cursor::new(bytes))
        .map_err(|error| JsValue::from_str(&format!("Roblox binary parsing failed: {error}")))?;

    let root_refs = dom.root().children().to_vec();
    let mut files = Vec::new();
    let mut warnings = Vec::new();
    let mut instance_count = 0usize;
    let mut script_count = 0usize;

    walk_instances(
        &dom,
        &root_refs,
        "",
        &mut files,
        &mut instance_count,
        &mut script_count,
        &mut warnings,
    ).map_err(|error| JsValue::from_str(&error))?;

    // Keep the complete snapshots at the ZIP root for quick access.
    let full_xml = xml_for_refs(&dom, &root_refs)
        .map_err(|error| JsValue::from_str(&error))?;
    add_base64_file(&mut files, "Full_Project.rbxlx".into(), full_xml.clone());
    add_base64_file(&mut files, "Full_Project.rbxmx".into(), full_xml);

    let manifest = serde_json::json!({
        "tool": "RBXM/RBXL Decompiler",
        "version": env!("CARGO_PKG_VERSION"),
        "input": filename,
        "instances": instance_count,
        "scripts_extracted": script_count,
        "folder_layout": {
            "Scripts/": "Readable Lua source, arranged in the original hierarchy.",
            "Instances/": "One .rbxmx companion per instance, arranged in the original hierarchy.",
            "/": "Complete XML snapshots and this manifest."
        },
        "snapshots": ["Full_Project.rbxlx", "Full_Project.rbxmx"],
        "notes": [
            "Script source is exported only when a readable Source string exists in the input.",
            "The XML snapshots preserve parsed instances and properties supported by the parser."
        ]
    });

    files.push(OutputFile {
        path: "manifest.json".into(),
        content: serde_json::to_string_pretty(&manifest)
            .map_err(|error| JsValue::from_str(&error.to_string()))?,
        encoding: "utf-8",
    });

    let result = ExportResult {
        input_name: filename.into(),
        instance_count,
        script_count,
        files,
        warnings,
    };

    serde_wasm_bindgen::to_value(&result)
        .map_err(|error| JsValue::from_str(&format!("Could not prepare export: {error}")))
}
