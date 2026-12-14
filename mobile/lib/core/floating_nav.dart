import 'package:flutter/material.dart';

class NavItem {
  const NavItem({required this.icon, required this.selectedIcon, required this.label, this.dot = false});
  final IconData icon, selectedIcon;
  final String label;
  final bool dot; // small red dot (e.g. unread notifications)
}

/// Floating dark-green pill; the selected destination expands into a white pill with its label.
class FloatingNavBar extends StatelessWidget {
  const FloatingNavBar({super.key, required this.items, required this.selectedIndex, required this.onSelected});
  final List<NavItem> items;
  final int selectedIndex;
  final ValueChanged<int> onSelected;

  static const _bg = Color(0xFF265A52), _idle = Color(0xFFB7D3CC), _dot = Color(0xFFF2674F);

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
        child: Container(
          height: 68,
          padding: const EdgeInsets.symmetric(horizontal: 8),
          decoration: BoxDecoration(color: _bg, borderRadius: BorderRadius.circular(34), boxShadow: const [BoxShadow(color: Color(0x33000000), blurRadius: 16, offset: Offset(0, 6))]),
          child: Row(children: [
            for (var i = 0; i < items.length; i++) Expanded(flex: i == selectedIndex ? 3 : 1, child: _Item(item: items[i], selected: i == selectedIndex, onTap: () => onSelected(i))),
          ]),
        ),
      ),
    );
  }
}

class _Item extends StatelessWidget {
  const _Item({required this.item, required this.selected, required this.onTap});
  final NavItem item;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final color = selected ? FloatingNavBar._bg : FloatingNavBar._idle;
    final icon = Stack(clipBehavior: Clip.none, children: [
      Icon(selected ? item.selectedIcon : item.icon, color: color, size: 24),
      if (item.dot) Positioned(top: -1, right: -2, child: Container(width: 9, height: 9, decoration: BoxDecoration(color: FloatingNavBar._dot, shape: BoxShape.circle, border: Border.all(color: selected ? Colors.white : FloatingNavBar._bg, width: 1.5)))),
    ]);
    return Semantics(
      button: true, selected: selected, label: item.label,
      child: InkResponse(
        onTap: onTap,
        radius: 32,
        child: Center(
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 220), curve: Curves.easeOut, height: 50,
            padding: EdgeInsets.symmetric(horizontal: selected ? 16 : 8), alignment: Alignment.center,
            decoration: BoxDecoration(color: selected ? Colors.white : Colors.transparent, borderRadius: BorderRadius.circular(25)),
            child: selected
                ? Row(mainAxisSize: MainAxisSize.min, children: [icon, const SizedBox(width: 8), Flexible(child: Text(item.label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: color, fontWeight: FontWeight.w800, fontSize: 15)))])
                : icon,
          ),
        ),
      ),
    );
  }
}
