import type { PointerEvent as ReactPointerEvent } from "react";
import type { ShopCouponDto, ShopMemberDto } from "../../../types/shop";
import {
  interpolateMemberText,
  type MemberCardSide,
  type MemberCardTemplate,
} from "../../../types/memberCard";
import {
  CouponCardRenderer,
  type DragPayload,
  type DropTargetSpec,
} from "../coupons/CouponCardRenderer";

const DUMMY_COUPON: ShopCouponDto = {
  id: 0,
  uuid: "member-card-adapter",
  code: "SHM-0001",
  name: "",
  discount_type: "fixed",
  discount_value: 0,
  max_discount_amount: null,
  min_purchase: 0,
  start_date: null,
  end_date: null,
  max_uses: null,
  max_uses_per_member: null,
  used_count: 0,
  stackable: false,
  is_active: true,
  updated_at: "",
};

interface MemberCardRendererProps {
  template: MemberCardTemplate;
  side: MemberCardSide;
  member: ShopMemberDto;
  shopName: string;
  fixedHeightMm?: number;
  selectedBlockId?: string | null;
  onSelectBlock?: (id: string) => void;
  isDragging?: boolean;
  activeDropTarget?: DropTargetSpec | null;
  onStartPointerDrag?: (e: ReactPointerEvent, payload: DragPayload) => void;
}

export function MemberCardRenderer({
  template,
  side,
  member,
  shopName,
  fixedHeightMm,
  selectedBlockId,
  onSelectBlock,
  isDragging,
  activeDropTarget,
  onStartPointerDrag,
}: MemberCardRendererProps) {
  const face = side === "back" ? template.back : template.front;
  return (
    <CouponCardRenderer
      template={face}
      coupon={DUMMY_COUPON}
      shopName={shopName}
      fixedHeightMm={fixedHeightMm}
      selectedBlockId={selectedBlockId}
      onSelectBlock={onSelectBlock}
      isDragging={isDragging}
      activeDropTarget={activeDropTarget}
      onStartPointerDrag={onStartPointerDrag}
      resolveText={(raw) => interpolateMemberText(raw, member, shopName)}
      barcodeValue={member.member_code}
    />
  );
}
