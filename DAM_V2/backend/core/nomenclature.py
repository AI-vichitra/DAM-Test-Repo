import re
import unicodedata
from pathlib import Path


DEFAULT_TEMPLATE = "{company}_{project}_{dataset}_{description}_v{version}"
DEFAULT_NO_PROJECT_TEMPLATE = "{company}_{dataset}_{description}_v{version}"


def slugify_segment(text: str, max_len: int = 40, keep_case: bool = False) -> str:
    """Normalize a filename segment: transliterate accents/non-ASCII, keep alphanumeric and hyphens."""
    normalized = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode("ascii")
    if not keep_case:
        normalized = normalized.lower()
    cleaned = re.sub(r"[^a-zA-Z0-9]+", "-", normalized).strip("-")
    if max_len > 0:
        cleaned = cleaned[:max_len].strip("-")
    return cleaned or "asset"


def build_file_name(
    *,
    company_name: str,
    project_name: str | None,
    data_set: str,
    description: str,
    version: int,
    original_filename: str,
    template: str | None = None,
    max_description_len: int = 40,
) -> str:
    """Build standardized filename: <Company>_<Project>_<DataSet>_<Description>_v<Version>.<ext>
    Leaves out <Project> when company has no project level.
    """
    ext = Path(original_filename).suffix.lower()
    comp_seg = slugify_segment(company_name, max_len=40, keep_case=True)
    ds_seg = slugify_segment(data_set, max_len=30, keep_case=True)
    desc_seg = slugify_segment(description, max_len=max_description_len, keep_case=False)

    if project_name:
        proj_seg = slugify_segment(project_name, max_len=40, keep_case=True)
        tpl = template or DEFAULT_TEMPLATE
        stem = tpl.format(
            company=comp_seg,
            project=proj_seg,
            dataset=ds_seg,
            description=desc_seg,
            version=version,
        )
    else:
        if template and "{project}_" in template:
            tpl = template.replace("{project}_", "")
        elif template and "_{project}" in template:
            tpl = template.replace("_{project}", "")
        else:
            tpl = template or DEFAULT_NO_PROJECT_TEMPLATE
        stem = tpl.format(
            company=comp_seg,
            project="",
            dataset=ds_seg,
            description=desc_seg,
            version=version,
        )

    stem = re.sub(r"__+", "_", stem).strip("_")
    return f"{stem}{ext}"


def validate_file_name(
    name: str,
    *,
    company_name: str,
    project_name: str | None,
    data_set: str,
    version: int,
    template: str | None = None,
    max_description_len: int = 40,
) -> tuple[bool, list[str]]:
    """Validate that a filename matches the organization's naming convention."""
    errors: list[str] = []
    if not name or "." not in name:
        errors.append("Filename must include a valid file extension.")
        return False, errors

    stem, _ext = name.rsplit(".", 1)
    comp_seg = slugify_segment(company_name, max_len=40, keep_case=True)
    ds_seg = slugify_segment(data_set, max_len=30, keep_case=True)

    if project_name:
        proj_seg = slugify_segment(project_name, max_len=40, keep_case=True)
        expected_prefix = f"{comp_seg}_{proj_seg}_{ds_seg}_"
    else:
        expected_prefix = f"{comp_seg}_{ds_seg}_"

    if not stem.startswith(expected_prefix):
        errors.append(f"Filename must start with '{expected_prefix}<description>_v{version}'.")

    if not re.search(rf"_v{version}$", stem):
        errors.append(f"Filename must end with version suffix '_v{version}'.")

    if stem.startswith(expected_prefix):
        desc_part = stem[len(expected_prefix) :]
        desc_part = re.sub(r"_v\d+$", "", desc_part)
        if not desc_part or not re.fullmatch(r"[a-z0-9-]+", desc_part):
            errors.append("Description segment must contain lowercase letters, digits, or hyphens only.")
        elif len(desc_part) > max_description_len:
            errors.append(f"Description segment must be at most {max_description_len} characters.")

    return len(errors) == 0, errors
