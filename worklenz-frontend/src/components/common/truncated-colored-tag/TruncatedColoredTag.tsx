import React, { useRef, useState } from 'react';
import { Tag, Tooltip, Typography } from '@/shared/antd-imports';
import { toSolidTagColor } from '@/utils/colorUtils';

interface TruncatedColoredTagProps {
  label: string;
  color?: string;
  fontSize?: number;
}

// A colored status Tag that ellipsizes a long label to its container width.
// The tooltip only appears when the label is actually clipped. That is checked on
// hover: Typography's own ellipsis measures every label on each step of a resize.
export const TruncatedColoredTag: React.FC<TruncatedColoredTagProps> = ({
  label,
  color,
  fontSize = 11,
}) => {
  const labelRef = useRef<HTMLSpanElement>(null);
  const [isTooltipOpen, setIsTooltipOpen] = useState(false);

  const handleOpenChange = (isOpen: boolean) => {
    const element = labelRef.current;
    setIsTooltipOpen(isOpen && !!element && element.scrollWidth > element.clientWidth);
  };

  return (
    <Tag
      color={toSolidTagColor(color)}
      style={{
        margin: 0,
        fontSize,
        maxWidth: '100%',
        overflow: 'hidden',
        display: 'inline-flex',
        alignItems: 'center',
      }}
    >
      <Tooltip title={label} open={isTooltipOpen} onOpenChange={handleOpenChange}>
        <Typography.Text
          ref={labelRef}
          className="truncate"
          style={{ color: 'inherit', fontSize, maxWidth: '100%' }}
        >
          {label}
        </Typography.Text>
      </Tooltip>
    </Tag>
  );
};
