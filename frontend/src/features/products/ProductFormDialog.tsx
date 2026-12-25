import { useState, type FormEvent } from "react";
import { Dialog } from "../../components/Dialog";
import { ApiError } from "../../lib/api";
import {
  isSafeHttpUrl,
  paiseToRupeesInput,
  rupeesToPaise,
} from "../../lib/format";
import type {
  Category,
  CreateProductPayload,
  Product,
  UpdateProductPayload,
} from "../../types/api";

const SKU_REGEX = /^[A-Z0-9-]+$/;
const MAX_INT32 = 2_147_483_647;

type ProductFieldName =
  | "sku"
  | "name"
  | "description"
  | "categoryId"
  | "price"
  | "costPrice"
  | "stockQuantity"
  | "imageUrl";

type FieldErrors = Partial<Record<ProductFieldName, string>>;

interface ProductFormDialogProps {
  open: boolean;
  onClose: () => void;
  categories: Category[];
  product: Product | null;
  onSubmit: (
    payload: CreateProductPayload | UpdateProductPayload,
  ) => Promise<void>;
  isPending: boolean;
}

function mapServerField(pathSegment: string | number | undefined): ProductFieldName | null {
  switch (pathSegment) {
    case "sku":
      return "sku";
    case "name":
      return "name";
    case "description":
      return "description";
    case "categoryId":
      return "categoryId";
    case "pricePaise":
      return "price";
    case "costPricePaise":
      return "costPrice";
    case "stockQuantity":
      return "stockQuantity";
    case "imageUrl":
      return "imageUrl";
    default:
      return null;
  }
}

export function ProductFormDialog({
  open,
  onClose,
  categories,
  product,
  onSubmit,
  isPending,
}: ProductFormDialogProps) {
  const isEdit = product !== null;

  const [sku, setSku] = useState(product?.sku ?? "");
  const [name, setName] = useState(product?.name ?? "");
  const [description, setDescription] = useState(product?.description ?? "");
  const [categoryId, setCategoryId] = useState(
    product?.categoryId ?? categories[0]?.id ?? "",
  );
  const [price, setPrice] = useState(
    product ? paiseToRupeesInput(product.pricePaise) : "",
  );
  const [costPrice, setCostPrice] = useState(
    product?.costPricePaise !== undefined
      ? paiseToRupeesInput(product.costPricePaise)
      : "",
  );
  const [stockQuantity, setStockQuantity] = useState(
    product ? String(product.stockQuantity) : "0",
  );
  const [imageUrl, setImageUrl] = useState(product?.imageUrl ?? "");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  function validateClient():
    | { ok: true; payload: CreateProductPayload }
    | { ok: false; errors: FieldErrors } {
    const errors: FieldErrors = {};
    const cleanSku = sku.trim().toUpperCase();
    const cleanName = name.trim();
    const cleanDesc = description.trim();
    const cleanImage = imageUrl.trim();

    if (!cleanSku || cleanSku.length > 64 || !SKU_REGEX.test(cleanSku)) {
      errors.sku =
        "SKU must be 1–64 uppercase letters, numbers, or hyphens.";
    }
    if (!cleanName || cleanName.length > 200) {
      errors.name = "Name must be between 1 and 200 characters.";
    }
    if (cleanDesc.length > 5000) {
      errors.description = "Description must be at most 5000 characters.";
    }
    if (!categoryId) {
      errors.categoryId = "Category is required.";
    }

    const priceRes = rupeesToPaise(price);
    if (!priceRes.ok) {
      errors.price = priceRes.error;
    }

    const costRes = rupeesToPaise(costPrice);
    if (!costRes.ok) {
      errors.costPrice = costRes.error;
    }

    const parsedStock = Number(stockQuantity.trim());
    if (
      stockQuantity.trim() === "" ||
      !Number.isInteger(parsedStock) ||
      parsedStock < 0 ||
      parsedStock > MAX_INT32
    ) {
      errors.stockQuantity = "Stock must be a non-negative whole number.";
    }

    if (cleanImage) {
      if (cleanImage.length > 2048 || !isSafeHttpUrl(cleanImage)) {
        errors.imageUrl = "Image URL must be a valid http or https URL.";
      }
    }

    if (Object.keys(errors).length > 0 || !priceRes.ok || !costRes.ok) {
      return { ok: false, errors };
    }

    return {
      ok: true,
      payload: {
        sku: cleanSku,
        name: cleanName,
        description: cleanDesc,
        categoryId,
        pricePaise: priceRes.paise,
        costPricePaise: costRes.paise,
        stockQuantity: parsedStock,
        imageUrl: cleanImage || null,
      },
    };
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);

    const validation = validateClient();
    if (!validation.ok) {
      setFieldErrors(validation.errors);
      return;
    }
    setFieldErrors({});

    try {
      await onSubmit(validation.payload);
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 409) {
          setFieldErrors({ sku: err.message });
          return;
        }
        if (Array.isArray(err.details)) {
          const nextErrors: FieldErrors = {};
          for (const issue of err.details) {
            const field = mapServerField(issue.path?.[0]);
            if (field) {
              nextErrors[field] = issue.message;
            }
          }
          if (Object.keys(nextErrors).length > 0) {
            setFieldErrors(nextErrors);
            return;
          }
        }
        setFormError(err.message);
      } else {
        setFormError("Unable to save product.");
      }
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={isEdit ? "Edit Product" : "Create Product"}
      titleId="product-form-title"
    >
      {formError && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-[var(--color-danger)]/40 bg-[var(--color-danger)]/10 px-3.5 py-2.5 text-sm text-[var(--color-danger)]"
        >
          {formError}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div>
          <label htmlFor="prod-sku" className="block text-sm font-medium">
            SKU
          </label>
          <input
            id="prod-sku"
            type="text"
            value={sku}
            onChange={(e) => setSku(e.target.value)}
            aria-invalid={Boolean(fieldErrors.sku)}
            aria-describedby={fieldErrors.sku ? "prod-sku-err" : undefined}
            className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm focus:border-[var(--color-accent)] focus:outline-none"
            placeholder="ELEC-001"
          />
          {fieldErrors.sku && (
            <p id="prod-sku-err" className="mt-1 text-xs text-[var(--color-danger)]">
              {fieldErrors.sku}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="prod-name" className="block text-sm font-medium">
            Name
          </label>
          <input
            id="prod-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={Boolean(fieldErrors.name)}
            aria-describedby={fieldErrors.name ? "prod-name-err" : undefined}
            className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm focus:border-[var(--color-accent)] focus:outline-none"
          />
          {fieldErrors.name && (
            <p id="prod-name-err" className="mt-1 text-xs text-[var(--color-danger)]">
              {fieldErrors.name}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="prod-category" className="block text-sm font-medium">
            Category
          </label>
          <select
            id="prod-category"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            aria-invalid={Boolean(fieldErrors.categoryId)}
            aria-describedby={
              fieldErrors.categoryId ? "prod-category-err" : undefined
            }
            className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm focus:border-[var(--color-accent)] focus:outline-none"
          >
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name}
              </option>
            ))}
          </select>
          {fieldErrors.categoryId && (
            <p
              id="prod-category-err"
              className="mt-1 text-xs text-[var(--color-danger)]"
            >
              {fieldErrors.categoryId}
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="prod-price" className="block text-sm font-medium">
              Price (INR)
            </label>
            <input
              id="prod-price"
              type="text"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              aria-invalid={Boolean(fieldErrors.price)}
              aria-describedby={fieldErrors.price ? "prod-price-err" : undefined}
              className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm focus:border-[var(--color-accent)] focus:outline-none"
              placeholder="1999.00"
            />
            {fieldErrors.price && (
              <p
                id="prod-price-err"
                className="mt-1 text-xs text-[var(--color-danger)]"
              >
                {fieldErrors.price}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="prod-cost" className="block text-sm font-medium">
              Cost Price (INR)
            </label>
            <input
              id="prod-cost"
              type="text"
              inputMode="decimal"
              value={costPrice}
              onChange={(e) => setCostPrice(e.target.value)}
              aria-invalid={Boolean(fieldErrors.costPrice)}
              aria-describedby={
                fieldErrors.costPrice ? "prod-cost-err" : undefined
              }
              className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm focus:border-[var(--color-accent)] focus:outline-none"
              placeholder="1200.00"
            />
            {fieldErrors.costPrice && (
              <p
                id="prod-cost-err"
                className="mt-1 text-xs text-[var(--color-danger)]"
              >
                {fieldErrors.costPrice}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="prod-stock" className="block text-sm font-medium">
              Stock
            </label>
            <input
              id="prod-stock"
              type="number"
              min={0}
              step={1}
              value={stockQuantity}
              onChange={(e) => setStockQuantity(e.target.value)}
              aria-invalid={Boolean(fieldErrors.stockQuantity)}
              aria-describedby={
                fieldErrors.stockQuantity ? "prod-stock-err" : undefined
              }
              className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm focus:border-[var(--color-accent)] focus:outline-none"
            />
            {fieldErrors.stockQuantity && (
              <p
                id="prod-stock-err"
                className="mt-1 text-xs text-[var(--color-danger)]"
              >
                {fieldErrors.stockQuantity}
              </p>
            )}
          </div>
        </div>

        <div>
          <label htmlFor="prod-desc" className="block text-sm font-medium">
            Description
          </label>
          <textarea
            id="prod-desc"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            aria-invalid={Boolean(fieldErrors.description)}
            aria-describedby={
              fieldErrors.description ? "prod-desc-err" : undefined
            }
            className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm focus:border-[var(--color-accent)] focus:outline-none"
          />
          {fieldErrors.description && (
            <p id="prod-desc-err" className="mt-1 text-xs text-[var(--color-danger)]">
              {fieldErrors.description}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="prod-image" className="block text-sm font-medium">
            Image URL (optional)
          </label>
          <input
            id="prod-image"
            type="url"
            value={imageUrl}
            onChange={(e) => setImageUrl(e.target.value)}
            aria-invalid={Boolean(fieldErrors.imageUrl)}
            aria-describedby={fieldErrors.imageUrl ? "prod-image-err" : undefined}
            className="mt-1 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-sm focus:border-[var(--color-accent)] focus:outline-none"
            placeholder="https://example.com/product.jpg"
          />
          {fieldErrors.imageUrl && (
            <p
              id="prod-image-err"
              className="mt-1 text-xs text-[var(--color-danger)]"
            >
              {fieldErrors.imageUrl}
            </p>
          )}
        </div>

        <div className="flex justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isPending}
            className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-elevated)] px-4 py-2 text-sm font-medium text-[var(--color-text)] hover:border-[var(--color-accent)] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isPending}
            className="rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-semibold text-slate-950 hover:opacity-90 disabled:opacity-50"
          >
            {isPending ? "Saving…" : isEdit ? "Save changes" : "Create product"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
