//! The plugins folder of the app: each folder in it holds the library of one plugin, which the server of the app
//! serves to the page under `/plugins/`.

use std::path::{Component, Path, PathBuf};

use serde_json::{Value, json};

/// The manifest of the library of a plugin, which Module Federation writes, with the data of the app at
/// `metaData.scApp`.
const MANIFEST: &str = "mf-manifest.json";

/// The plugins of the folder `dir`: one `{ id, url }` per folder with a manifest, in the order of the ids.
/// `base` is the URL of `/plugins/` on the server of the app. A missing folder holds no plugin.
pub(crate) fn list(dir: &Path, base: &str) -> Value {
    ids(dir)
        .into_iter()
        .map(|id| json!({ "id": id, "url": format!("{base}{id}/") }))
        .collect()
}

/// The version of the contract between the app and a plugin: the `SDK_VERSION` of
/// `packages/sclang-rpc-cli/src/plugin.ts`, which a test compares.
pub(crate) const SDK_VERSION: u64 = 12;

/// The names of the folders of `dir` that hold a manifest, in order.
pub(crate) fn ids(dir: &Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut ids: Vec<String> = entries
        .filter_map(Result::ok)
        .filter(|entry| entry.path().join(MANIFEST).is_file())
        .filter_map(|entry| entry.file_name().into_string().ok())
        .collect();
    ids.sort();
    ids
}

/// The folders that the plugins `ids` of the folder `dir` give to sclang: the `includePaths` of each manifest, under
/// the folder of its plugin. A manifest that the page refuses whole gives none, and the page reports it: one that does
/// not read, with another `sdkVersion`, another `name` than its folder, or `widgets` that are not an object. The page
/// also refuses a manifest with a widget that is not valid, such as a field of a type that it does not know: this
/// check misses it, and gives its include paths. A manifest with an include path that is not valid gives none either,
/// and a problem that names its plugin.
pub(crate) fn include_paths(dir: &Path, ids: &[String]) -> (Vec<PathBuf>, Vec<String>) {
    let mut paths = Vec::new();
    let mut problems = Vec::new();
    for id in ids {
        match folders(&dir.join(id), id) {
            Ok(folders) => paths.extend(folders),
            Err(problem) => problems.push(format!(
                "the sclang code of the plugin {id} is not available: {problem}"
            )),
        }
    }
    (paths, problems)
}

/// The folders of the `includePaths` of the manifest of the plugin `id`, in its folder `plugin`.
fn folders(plugin: &Path, id: &str) -> Result<Vec<PathBuf>, String> {
    let Some(manifest) = std::fs::read_to_string(plugin.join(MANIFEST))
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
    else {
        return Ok(Vec::new());
    };
    let app = |key: &str| manifest.pointer(&format!("/metaData/scApp/{key}"));
    let accepted = app("sdkVersion").and_then(Value::as_u64) == Some(SDK_VERSION)
        && manifest.get("name").and_then(Value::as_str) == Some(id)
        && app("widgets").is_some_and(Value::is_object);
    let Some(entries) = app("includePaths").filter(|_| accepted) else {
        return Ok(Vec::new());
    };
    let entries = entries
        .as_array()
        .ok_or_else(|| format!("includePaths must be a list of folders, not {entries}"))?;
    entries
        .iter()
        .map(|entry| {
            let path = entry
                .as_str()
                .ok_or_else(|| format!("includePaths must hold paths, not {entry}"))?;
            let folder = resolve(plugin, path).ok_or_else(|| {
                format!("the include path {path} must be a folder inside the plugin")
            })?;
            if folder.is_dir() {
                Ok(folder)
            } else {
                Err(format!("the include path {path} is not a folder"))
            }
        })
        .collect()
}

/// The file of `path`, a path under `/plugins/`, in the plugins folder `dir`. None when a component of `path` is
/// not a plain name, such as `..` or a root, and for an empty path.
pub(crate) fn resolve(dir: &Path, path: &str) -> Option<PathBuf> {
    let path = Path::new(path);
    let mut components = path.components().peekable();
    components.peek()?;
    components
        .all(|component| matches!(component, Component::Normal(_)))
        .then(|| dir.join(path))
}

/// The media type of a file of a plugin, from its extension.
pub(crate) fn content_type(file: &Path) -> &'static str {
    match file.extension().and_then(|extension| extension.to_str()) {
        Some("js" | "mjs") => "text/javascript; charset=utf-8",
        Some("json" | "map") => "application/json",
        Some("css") => "text/css; charset=utf-8",
        Some("html") => "text/html; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("wasm") => "application/wasm",
        Some("txt" | "scd") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::TempDir;

    #[test]
    fn the_list_holds_the_folders_with_a_manifest_in_the_order_of_the_ids() {
        let dir = TempDir::new("plugins-list");
        for folder in ["zeta", "alpha", "no-manifest"] {
            std::fs::create_dir_all(dir.join(folder)).unwrap();
        }
        std::fs::write(dir.join("zeta/mf-manifest.json"), "{}").unwrap();
        std::fs::write(dir.join("alpha/mf-manifest.json"), "{}").unwrap();
        std::fs::write(dir.join("loose.json"), "{}").unwrap();
        let base = "http://127.0.0.1:57131/plugins/";
        assert_eq!(
            list(&dir, base),
            json!([
                { "id": "alpha", "url": "http://127.0.0.1:57131/plugins/alpha/" },
                { "id": "zeta", "url": "http://127.0.0.1:57131/plugins/zeta/" },
            ])
        );
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(list(&dir, base), json!([]));
    }

    /// The mf-manifest.json of the plugin `id`, built for the contract of the app, with `more` fields in its data for
    /// the app.
    fn manifest(id: &str, more: &str) -> String {
        format!(
            r#"{{ "name": "{id}", "metaData": {{ "scApp": {{ "sdkVersion": {SDK_VERSION}, "widgets": {{}}{more} }} }} }}"#
        )
    }

    #[test]
    fn the_include_paths_come_from_the_manifests_and_a_bad_one_names_its_plugin() {
        let dir = TempDir::new("plugins-include");
        let plugin = |id: &str, manifest: &str, folders: &[&str]| {
            for folder in folders {
                std::fs::create_dir_all(dir.join(id).join(folder)).unwrap();
            }
            std::fs::create_dir_all(dir.join(id)).unwrap();
            std::fs::write(dir.join(id).join("mf-manifest.json"), manifest).unwrap();
        };
        plugin(
            "alpha",
            &manifest("alpha", r#", "includePaths": ["sclang", "more/sc"]"#),
            &["sclang", "more/sc"],
        );
        plugin("beta", &manifest("beta", ""), &[]);
        plugin(
            "delta",
            &manifest("delta", r#", "includePaths": ["../alpha/sclang"]"#),
            &[],
        );
        plugin(
            "epsilon",
            &manifest("epsilon", r#", "includePaths": ["/etc"]"#),
            &[],
        );
        plugin(
            "zeta",
            &manifest("zeta", r#", "includePaths": ["missing"]"#),
            &[],
        );
        plugin("theta", "not json", &[]);
        plugin(
            "iota",
            &manifest("iota", r#", "includePaths": ["sclang"]"#).replace(
                &format!("\"sdkVersion\": {SDK_VERSION}"),
                "\"sdkVersion\": 1",
            ),
            &["sclang"],
        );
        plugin(
            "kappa",
            &manifest("other", r#", "includePaths": ["sclang"]"#),
            &["sclang"],
        );
        plugin(
            "lambda",
            &manifest("lambda", r#", "includePaths": ["sclang"]"#)
                .replace(r#""widgets": {}"#, r#""widgets": []"#),
            &["sclang"],
        );
        let (paths, problems) = include_paths(&dir, &ids(&dir));
        assert_eq!(
            paths,
            vec![dir.join("alpha/sclang"), dir.join("alpha/more/sc")]
        );
        let named = ["delta", "epsilon", "zeta"];
        assert_eq!(problems.len(), named.len(), "{problems:?}");
        for (id, problem) in named.iter().zip(&problems) {
            assert!(problem.contains(id), "{id}: {problem}");
        }
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(include_paths(&dir, &ids(&dir)), (Vec::new(), Vec::new()));
    }

    #[test]
    fn only_the_plugins_of_the_list_give_their_include_paths() {
        let dir = TempDir::new("plugins-include-list");
        for id in ["listed", "later"] {
            std::fs::create_dir_all(dir.join(id).join("sclang")).unwrap();
            std::fs::write(
                dir.join(id).join("mf-manifest.json"),
                manifest(id, r#", "includePaths": ["sclang"]"#),
            )
            .unwrap();
        }
        assert_eq!(
            include_paths(&dir, &["listed".to_owned()]),
            (vec![dir.join("listed/sclang")], Vec::new())
        );
    }

    #[test]
    fn an_include_path_goes_through_a_plugin_folder_that_is_a_link() {
        let dir = TempDir::new("plugins-include-link");
        std::fs::create_dir_all(dir.join("lib/sclang")).unwrap();
        std::fs::create_dir_all(dir.join("plugins")).unwrap();
        std::fs::write(
            dir.join("lib/mf-manifest.json"),
            manifest("example", r#", "includePaths": ["sclang"]"#),
        )
        .unwrap();
        std::os::unix::fs::symlink(dir.join("lib"), dir.join("plugins/example")).unwrap();
        let plugins = dir.join("plugins");
        assert_eq!(
            include_paths(&plugins, &ids(&plugins)),
            (vec![dir.join("plugins/example/sclang")], Vec::new())
        );
    }

    #[test]
    fn the_version_of_the_contract_is_the_one_of_the_plugins() {
        let contract =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../packages/sclang-rpc-cli/src/plugin.ts");
        let source = std::fs::read_to_string(&contract).unwrap();
        assert!(
            source.contains(&format!("export const SDK_VERSION = {SDK_VERSION};")),
            "{} and plugins.rs differ",
            contract.display()
        );
    }
}
